#!/usr/bin/env python3
"""Fetch a public WeChat article and update the static 「小明盘后」 data.

Only text explicitly present in the article's #js_content element is kept.
The article URL is a per-post short link, so this tool accepts the day's URL
instead of guessing article IDs. WeChat's public account history requires a
logged-in WeChat session and is intentionally not scraped here.
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
LOCAL_DATA_PATH = ROOT / "mobile" / "data" / "xiaoming.json"
PAGES_DATA_PATH = ROOT / "data" / "xiaoming.json"
DATA_PATH = LOCAL_DATA_PATH if (ROOT / "mobile").is_dir() else PAGES_DATA_PATH
SHANGHAI = timezone(timedelta(hours=8))
UA_MOBILE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.50.2701"
)
UA_DESKTOP = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Safari/537.36"
)
FOOTER_LABELS = {"点点赞", "点分享", "点在看", "点赞", "分享", "在看", "收藏", "留言"}


class FetchError(RuntimeError):
    pass


@dataclass
class ParsedArticle:
    slug: str
    url: str
    title: str
    account: str
    author: str
    biz: str
    account_id: str
    published_at: str
    paragraphs: list[str]
    images: list[dict[str, str]]


class ArticleBodyParser(HTMLParser):
    """Capture the text under <div id="js_content"> without keeping raw markup."""

    BLOCKS = {"p", "section", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "br"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.active = False
        self.depth = 0
        self.parts: list[str] = []
        self.images: list[dict[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {k: v or "" for k, v in attrs}
        if tag == "div" and values.get("id") == "js_content":
            self.active = True
            self.depth = 1
            return
        if not self.active:
            return
        if tag == "div":
            self.depth += 1
        if tag in self.BLOCKS:
            self.parts.append("\n")
        if tag == "img":
            width = _to_int(values.get("data-w") or values.get("width"))
            src = values.get("data-src") or values.get("src") or ""
            if src.startswith("https://mmbiz.qpic.cn/") and width > 100:
                self.images.append({"url": src, "width": str(width)})

    def handle_endtag(self, tag: str) -> None:
        if not self.active:
            return
        if tag == "div":
            self.depth -= 1
            if self.depth == 0:
                self.active = False
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self.active:
            self.parts.append(data)


def _to_int(value: str | int | None) -> int:
    try:
        return int(float(value or 0))
    except (TypeError, ValueError):
        return 0


def _meta(html: str, name: str) -> str:
    pattern = re.compile(
        r'<meta\s+(?:[^>]*?\s)?(?:property|name)=["\']' + re.escape(name)
        + r'["\']\s+content=["\'](.*?)["\']',
        re.IGNORECASE | re.DOTALL,
    )
    found = pattern.search(html)
    return re.sub(r"\s+", " ", found.group(1)).strip() if found else ""


def _js_string(html: str, name: str) -> str:
    found = re.search(
        r"var\s+" + re.escape(name)
        + r"\s*=\s*(?:htmlDecode\(\s*)?(?:['\"]((?:\\.|[^'\"])*)['\"]|(\d+))",
        html,
    )
    if not found:
        return ""
    return found.group(1) if found.group(1) is not None else (found.group(2) or "")


def _clean_paragraphs(raw: str) -> list[str]:
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\t\f\v\u00a0\u2002\u2003\u200b\u200c\u200d]+", " ", text)
    text = re.sub(r" {2,}", " ", text)
    lines = [line.strip() for line in text.split("\n")]
    lines = [line for line in lines if line]
    while lines and lines[-1] in FOOTER_LABELS:
        lines.pop()
    return lines


def _canonical_url(input_url: str, html: str) -> str:
    parsed = urllib.parse.urlsplit(input_url)
    if parsed.netloc.lower() != "mp.weixin.qq.com":
        raise FetchError("只接受 mp.weixin.qq.com 的公众号文章链接")
    # A Sogou-result URL is a temporary signed /s?src=... URL. Prefer the
    # article's own canonical short link from og:url, so the static data uses
    # the durable address a human could open.
    meta_url = _meta(html, "og:url").split("?", 1)[0].rstrip("/")
    if re.fullmatch(r"https://mp\.weixin\.qq\.com/s/[A-Za-z0-9_-]{8,}", meta_url):
        return meta_url
    if parsed.path.startswith("/s/"):
        slug = parsed.path.split("/s/", 1)[1].split("/", 1)[0]
        if re.fullmatch(r"[A-Za-z0-9_-]{8,}", slug):
            return f"https://mp.weixin.qq.com/s/{slug}"
    found = _meta(html, "og:url").split("?", 1)[0].rstrip("/")
    if found.startswith("https://mp.weixin.qq.com/s?"):
        return found
    if parsed.path == "/s" and parsed.query:
        return f"https://mp.weixin.qq.com/s?{parsed.query}"
    raise FetchError("无法识别公众号文章链接")


def parse_article(html: str, input_url: str, fetched_at: datetime | None = None) -> ParsedArticle:
    if "wappoc_appmsgcaptcha" in html[:5000] or "环境异常" in html[:20000] and "js_content" not in html:
        raise FetchError("微信返回了环境验证页，未取得文章正文")
    if 'id="js_content"' not in html:
        raise FetchError("该页面不是可读取的公众号文章，或文章已失效")
    body = ArticleBodyParser()
    body.feed(html)
    paragraphs = _clean_paragraphs("".join(body.parts))
    title = _meta(html, "og:title") or _js_string(html, "msg_title")
    account = _js_string(html, "nickname") or _meta(html, "og:site_name")
    author = _meta(html, "author")
    if not title or not account or not paragraphs:
        raise FetchError("文章关键字段缺失（标题、公众号名或正文为空）")
    ct = _to_int(re.search(r"var\s+ct\s*=\s*[\"'](\d+)", html).group(1) if re.search(r"var\s+ct\s*=\s*[\"'](\d+)", html) else 0)
    if not ct:
        ct = _to_int(re.search(r'publish_time["\']?\s*[:=]\s*(\d+)', html).group(1) if re.search(r'publish_time["\']?\s*[:=]\s*(\d+)', html) else 0)
    if not ct:
        raise FetchError("未取得文章发布时间")
    published = datetime.fromtimestamp(ct, SHANGHAI)
    fetched_at = fetched_at or datetime.now(SHANGHAI)
    slug = _canonical_url(input_url, html).rstrip("/").rsplit("/", 1)[-1].split("?", 1)[0]
    return ParsedArticle(
        slug=slug,
        url=_canonical_url(input_url, html),
        title=title,
        account=account,
        author=author or account,
        biz=_js_string(html, "biz"),
        account_id=_js_string(html, "user_name"),
        published_at=published.isoformat(timespec="seconds"),
        paragraphs=paragraphs,
        images=body.images,
    )


def fetch_html(url: str, timeout: int = 30) -> str:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc.lower() != "mp.weixin.qq.com":
        raise FetchError("只接受 https://mp.weixin.qq.com 的公众号文章链接")
    last: Exception | None = None
    for user_agent in (UA_MOBILE, UA_DESKTOP):
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": user_agent,
                "Referer": "https://mp.weixin.qq.com/",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "zh-CN,zh;q=0.9",
                "Accept-Encoding": "gzip",
            },
        )
        for attempt in range(2):
            try:
                with urllib.request.urlopen(request, timeout=timeout) as response:
                    raw = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                html = raw.decode("utf-8", "replace")
                if "js_content" not in html:
                    raise FetchError("微信未返回文章正文（可能触发环境验证）")
                return html
            except Exception as exc:  # urllib varies by host/runtime
                last = exc
                time.sleep(0.6 * (attempt + 1))
    raise FetchError(f"公众号文章读取失败：{last}")


def article_record(article: ParsedArticle) -> dict[str, Any]:
    return {
        "id": article.slug,
        "title": article.title,
        "account": article.account,
        "author": article.author,
        "publishedAt": article.published_at,
        "url": article.url,
        "biz": article.biz,
        "accountId": article.account_id,
        "paragraphs": article.paragraphs,
        "images": article.images,
    }


def update_data(
    url: str,
    data_path: Path = DATA_PATH,
    html: str | None = None,
    fetched_at: datetime | None = None,
    max_items: int = 12,
) -> tuple[dict[str, Any], bool]:
    html = html if html is not None else fetch_html(url)
    parsed = parse_article(html, url, fetched_at=fetched_at)
    now = (fetched_at or datetime.now(SHANGHAI)).isoformat(timespec="seconds")
    if data_path.exists():
        data = json.loads(data_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("items"), list):
            raise FetchError("现有 xiaoming.json 结构不正确")
    else:
        data = {"version": 1, "items": []}
    # Keep account metadata on source only; the section is deliberately titled
    # “小明盘后” regardless of the hosting account's display name.
    items = [x for x in data["items"] if isinstance(x, dict) and x.get("id") != parsed.slug]
    record = article_record(parsed)
    items.insert(0, record)
    items = sorted(items, key=lambda x: x.get("publishedAt", ""), reverse=True)[:max_items]
    data.update(
        {
            "version": 1,
            "source": {
                "name": parsed.account,
                "author": parsed.author,
                "biz": parsed.biz,
                "accountId": parsed.account_id,
            },
            "updatedAt": now,
            "items": items,
        }
    )
    data_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = data_path.with_suffix(data_path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(data_path)
    return data, True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="更新四度空间手机版的「小明盘后」文章数据")
    parser.add_argument("urls", nargs="*", help="微信公众号文章 URL（可一次给多篇）")
    parser.add_argument("--data", type=Path, default=DATA_PATH)
    args = parser.parse_args(argv)
    urls = args.urls
    if not urls:
        parser.error("请提供当天的小明盘后文章链接，例如 https://mp.weixin.qq.com/s/...")
    for url in urls:
        try:
            data, _ = update_data(url, args.data)
            item = data["items"][0]
            print(f"更新成功：{item['title']} | {item['publishedAt']} | {item['account']} | 共{len(data['items'])}篇")
        except Exception as exc:
            print(f"更新失败：{url} -> {exc}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
