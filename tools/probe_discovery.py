#!/usr/bin/env python3
"""Temporary diagnostic: find a GitHub-runner-friendly discovery source."""

from __future__ import annotations

import base64
import gzip
import html
import re
import urllib.error
import urllib.parse
import urllib.request

from update_xiaoming import FetchError, fetch_html, parse_article


TITLE = "小明261230总结"
ACCOUNT = "红彤彤小圈子"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/132.0 Safari/537.36"
)


def get(url: str, timeout: int = 18):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Accept-Encoding": "gzip",
            "Referer": "https://www.google.com/",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            if response.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            return response.status, response.geturl(), raw.decode("utf-8", "replace"), ""
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        if exc.headers.get("Content-Encoding") == "gzip" and raw:
            raw = gzip.decompress(raw)
        return exc.code, exc.geturl(), raw.decode("utf-8", "replace"), f"HTTP {exc.code}"
    except Exception as exc:
        return 0, "", "", f"{type(exc).__name__}: {exc}"


def _links(page: str) -> list[str]:
    found: list[str] = []
    for raw in re.findall(r"https?://mp\.weixin\.qq\.com/s[^\s\"'<>]+", html.unescape(page)):
        found.append(raw)
    for match in re.finditer(r'<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', page, re.S | re.I):
        href = html.unescape(match.group(1))
        label = html.unescape(re.sub(r"<[^>]+>", "", match.group(2)))
        decoded = href
        bing = re.search(r"[?&]u=a1([^&]+)", href)
        if bing:
            try:
                decoded = base64.urlsafe_b64decode(bing.group(1) + "===").decode("utf-8", "replace")
            except Exception:
                pass
        parsed = urllib.parse.urlsplit(decoded)
        if parsed.netloc.endswith("google.com") and parsed.path == "/url":
            decoded = urllib.parse.parse_qs(parsed.query).get("q", [decoded])[0]
        if "mp.weixin.qq.com" in decoded and decoded.startswith("http"):
            found.append(decoded)
        elif TITLE in label and len(label) < 80:
            found.append("RESULT_LABEL " + label.strip())
    return list(dict.fromkeys(found))


def report(name: str, status: int, final: str, page: str, error: str) -> None:
    links = _links(page)
    preview = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
    preview = re.sub(r"<[^>]+>", " ", preview)
    preview = re.sub(r"\s+", " ", html.unescape(preview)).strip()
    final_short = urllib.parse.urlsplit(final)
    print(
        f"PROBE {name}: status={status} final={final_short.netloc}{final_short.path} "
        f"bytes={len(page.encode('utf-8'))} title_hits={page.count(TITLE)} "
        f"account_hits={page.count(ACCOUNT)} mp_links={len(links)} "
        f"captcha={any(x in page[:20000] for x in ('验证码', 'antispider', 'captcha'))} "
        f"error={error}",
        flush=True,
    )
    if not page:
        return
    for link in links[:8]:
        print("  LINK", link[:300], flush=True)
    if not links:
        print("  PREVIEW", preview[:520], flush=True)


def test_article(name: str, url: str) -> None:
    try:
        page = fetch_html(url)
        article = parse_article(page, url)
        print(
            f"ARTICLE {name}: OK bytes={len(page)} title={article.title} "
            f"account={article.account} published={article.published_at} canonical={article.url}",
            flush=True,
        )
    except Exception as exc:
        print(f"ARTICLE {name}: FAIL {type(exc).__name__}: {exc}", flush=True)


def main() -> int:
    q = f'"{TITLE}"'
    engines = [
        ("bing", "https://www.bing.com/search?q=" + urllib.parse.quote(q) + "&setlang=zh-Hans&cc=CN"),
        ("google", "https://www.google.com/search?q=" + urllib.parse.quote(q) + "&num=20&hl=zh-CN"),
        ("baidu", "https://www.baidu.com/s?wd=" + urllib.parse.quote(q)),
        ("sogou_web", "https://www.sogou.com/web?query=" + urllib.parse.quote(q)),
        ("so360", "https://www.so.com/s?q=" + urllib.parse.quote(q)),
        ("duckduckgo", "https://html.duckduckgo.com/html/?q=" + urllib.parse.quote(q)),
        ("brave", "https://search.brave.com/search?q=" + urllib.parse.quote(q)),
        ("sogou_iweixin", "https://weixin.sogou.com/weixin?type=2&query=" + urllib.parse.quote(q) + "&page=1&ie=utf8"),
    ]
    for name, url in engines:
        status, final, page, error = get(url)
        report(name, status, final, page, error)
    test_article("known_short", "https://mp.weixin.qq.com/s/N516oz7KLrDIN7dZveZRwQ")
    test_article(
        "known_long",
        "https://mp.weixin.qq.com/s?__biz=MzI3MTE4ODY0Mw==&mid=2689781880&idx=1&sn=08b10e70f3478fe74c7331d5fa3c01fd",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
