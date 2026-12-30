#!/usr/bin/env python3
"""Best-effort discovery of today's public 小明…总结 article via Sogou mobile.

WeChat's own account-history endpoint needs a logged-in WeChat session. Sogou's
mobile web search is a public index and sometimes returns the article as a
short-lived signed mp.weixin.qq.com link. We accept only an exact expected
title, then verify the fetched article's publisher is 红彤彤小圈子 before
writing it into the static data.

This is a scheduled convenience, not a guarantee: Sogou may ask for a CAPTCHA
or may not have indexed today's post yet. A failed attempt leaves yesterday's
article untouched, and the manual Issue-comment updater remains available.
"""

from __future__ import annotations

import argparse
import gzip
import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, time
from pathlib import Path

from update_xiaoming import (
    DATA_PATH, SHANGHAI, FetchError, fetch_html, parse_article, update_data,
)


SEARCH_URL = "https://m.sogou.com/web/searchList.jsp?keyword="
UA = (
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/132.0 Mobile Safari/537.36"
)
EXPECTED_ACCOUNT = "红彤彤小圈子"


def expected_title(day: datetime) -> str:
    return f"小明{day.strftime('%y%m%d')}总结"


def extract_search_urls(page: str, title: str) -> list[str]:
    """Return mp.weixin URLs from a successful Sogou mobile result page."""
    # A short page with a CAPTCHA contains neither the exact title nor account.
    if title not in page or EXPECTED_ACCOUNT not in page:
        return []
    found: list[str] = []
    # Sogou wraps the destination in pcurl=... / url=... query parameters.
    for match in re.finditer(r'[?&](?:pcurl|url)=([^&"\'<>]+)', page):
        candidate = urllib.parse.unquote(html.unescape(match.group(1)))
        if re.match(r"^https://mp\.weixin\.qq\.com/s(?:\?|/)[A-Za-z0-9_?=&%*+./-]+$", candidate):
            found.append(candidate)
    # Some result layouts expose the original URL directly in embedded JSON.
    for match in re.finditer(r'https://mp\.weixin\.qq\.com/s(?:\?|/)[A-Za-z0-9_?=&%*+./-]+', page):
        found.append(html.unescape(match.group(0)))
    # De-duplicate in result order.
    return list(dict.fromkeys(found))


def _search_page(title: str, timeout: int = 20) -> tuple[str, str]:
    """Fetch one Sogou mobile results page and return (html, final_url)."""
    url = SEARCH_URL + urllib.parse.quote(f'"{title}"')
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Accept-Encoding": "gzip",
            "Referer": "https://m.sogou.com/",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        raw = response.read()
    if response.headers.get("Content-Encoding") == "gzip":
        raw = gzip.decompress(raw)
    return raw.decode("utf-8", "replace"), response.geturl()


def search_article_urls(title: str, timeout: int = 20) -> list[str]:
    """Query the public Sogou mobile index for one exact title."""
    page, final_url = _search_page(title, timeout=timeout)
    urls = extract_search_urls(page, title)
    final_parts = urllib.parse.urlsplit(final_url)
    print(
        f"AUTO_SEARCH title={title} results={len(urls)} page_bytes={len(page.encode('utf-8'))} "
        f"final_host={final_parts.netloc} final_path={final_parts.path} "
        f"title_hits={page.count(title)} account_hits={page.count(EXPECTED_ACCOUNT)} "
        f"captcha_markers={any(mark in page for mark in ('验证码', 'antispider', 'antispider'))}",
        flush=True,
    )
    if not urls:
        preview = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
        preview = re.sub(r"<[^>]+>", " ", preview)
        preview = re.sub(r"\s+", " ", html.unescape(preview)).strip()
        print(f"AUTO_SEARCH_PREVIEW {preview[:360]}", flush=True)
    return urls


def discover(
    data_path: Path = DATA_PATH,
    now: datetime | None = None,
    force: bool = False,
    search_date: date | None = None,
) -> str:
    """Try to add today's article. Returns a human-readable outcome."""
    now = (now or datetime.now(SHANGHAI)).astimezone(SHANGHAI)
    today = now.date().isoformat()
    data = json.loads(data_path.read_text(encoding="utf-8")) if data_path.exists() else {"items": []}
    items = data.get("items", [])
    # An explicit date is used for a controlled backfill/test. Normal scheduled
    # runs always look for the current Asia/Shanghai date.
    explicit = search_date is not None
    if not force and not explicit and items and str(items[0].get("publishedAt", ""))[:10] >= today:
        return f"已是最新：已有 {today} 的小明盘后，无需搜索"
    # Before the stated update window, avoid hammering Sogou; the scheduled
    # workflow runs from 18:00 CST onwards.
    if not force and not explicit and now.hour < 18:
        return "未到18:00更新时段，保留最近一篇文章"
    target_day = search_date or now.date()
    title = expected_title(datetime.combine(target_day, time.min))
    try:
        urls = search_article_urls(title)
    except Exception as exc:
        return f"搜索暂不可用（{type(exc).__name__}），保留最近一篇文章"
    if not urls:
        return f"暂未搜索到今天的《{title}》（可能尚未收录/要求验证），保留最近一篇文章"
    errors = []
    for url in urls[:3]:
        try:
            page = fetch_html(url)
            article = parse_article(page, url)
            if article.title != title:
                errors.append(f"标题不匹配：{article.title}")
                continue
            if article.account != EXPECTED_ACCOUNT:
                errors.append(f"账号不匹配：{article.account}")
                continue
            if article.published_at[:10] != target_day.isoformat():
                errors.append(f"发布日期不匹配：{article.published_at}")
                continue
            updated, _ = update_data(url, data_path, html=page, fetched_at=now)
            return f"发现并更新：{updated['items'][0]['title']}（{updated['items'][0]['publishedAt']}）"
        except FetchError as exc:
            errors.append(str(exc))
            time.sleep(0.5)
    return f"找到《{title}》候选 {len(urls)} 个，但正文抓取失败：{'；'.join(errors[:2])}；保留最近一篇文章"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="自动发现当天的小明盘后文章（搜狗移动搜索）")
    parser.add_argument("--data", type=Path, default=DATA_PATH)
    parser.add_argument("--force", action="store_true", help="即使已有当天文章也重新搜索（测试自动发现）")
    parser.add_argument("--date", type=date.fromisoformat, help="检索指定日期 YYYY-MM-DD（回填或验证用）")
    args = parser.parse_args(argv)
    try:
        message = discover(args.data, force=args.force, search_date=args.date)
    except Exception as exc:
        print(f"AUTO_DISCOVERY_ERROR {type(exc).__name__}: {exc}", flush=True)
        return 0  # a scheduled attempt should not turn into a noisy failed run
    print(message, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
