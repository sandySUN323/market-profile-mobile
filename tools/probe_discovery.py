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


def get(url: str, timeout: int = 18, user_agent: str = UA):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": user_agent,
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
    queries = [
        f'"{TITLE}"',
        f'"{TITLE}" 红彤彤小圈子',
    ]
    seen_anchors: set[str] = set()
    for index, query in enumerate(queries, 1):
        url = "https://www.baidu.com/s?wd=" + urllib.parse.quote(query)
        status, final, page, error = get(url)
        report(f"baidu_{index}", status, final, page, error)
        print(
            "BAIDU_STRUCTURE h3=", len(re.findall(r"<h3\b", page, re.I)),
            "baidu_links=", page.count("baidu.com/link?url="),
            "snapshot=", page.count("快照"),
            flush=True,
        )
        anchors_before = len(seen_anchors)
        for match in re.finditer(r'<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', page, re.S | re.I):
            href = html.unescape(match.group(1))
            label = html.unescape(re.sub(r"<[^>]+>", "", match.group(2))).strip()
            if TITLE not in label or len(label) > 120:
                continue
            if href.startswith("//"):
                href = "https:" + href
            if href in seen_anchors:
                continue
            seen_anchors.add(href)
            print("BAIDU_ANCHOR", label[:100], href[:450], flush=True)
            if not href.startswith(("http://", "https://")):
                continue
            if "baidu.com/s?wd=" in href and "link?url=" not in href:
                continue
            chain = trace_redirects(href)
            print("BAIDU_TRACE", " -> ".join(chain), flush=True)
            mp_url = next((item for item in reversed(chain) if "mp.weixin.qq.com/s" in item), "")
            if mp_url:
                test_article(f"baidu_candidate_{index}", mp_url)
            if len(seen_anchors) - anchors_before >= 6:
                break
        printed = 0
        for match in re.finditer(re.escape(TITLE), page):
            context = page[max(0, match.start() - 240): match.start() + 650]
            if not any(key in context for key in ("红彤彤", "mp.weixin", "link?url=", "c-title")):
                continue
            print("BAIDU_CONTEXT", re.sub(r"\s+", " ", context)[:850], flush=True)
            printed += 1
            if printed >= 4:
                break
    mobile_ua = (
        "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/132.0 Mobile Safari/537.36"
    )
    status, final, page, error = get(
        "https://m.baidu.com/s?wd=" + urllib.parse.quote(f'"{TITLE}" 红彤彤小圈子'),
        user_agent=mobile_ua,
    )
    report("baidu_mobile", status, final, page, error)
    print("BAIDU_MOBILE_LINKS", page.count("mp.weixin.qq.com"), page.count("link?url="), flush=True)
    return 0


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def trace_redirects(url: str, max_hops: int = 6) -> list[str]:
    opener = urllib.request.build_opener(_NoRedirect())
    current = url
    chain = [current]
    for _ in range(max_hops):
        request = urllib.request.Request(
            current, headers={"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"}
        )
        try:
            with opener.open(request, timeout=15) as response:
                response.read(1000)
                break
        except urllib.error.HTTPError as exc:
            if exc.code not in (301, 302, 303, 307, 308):
                chain.append(f"[HTTP {exc.code}]")
                break
            location = exc.headers.get("Location", "")
            if not location:
                chain.append(f"[{exc.code} no location]")
                break
            current = urllib.parse.urljoin(current, location)
            chain.append(current)
            if "mp.weixin.qq.com/s" in current:
                break
        except Exception as exc:
            chain.append(f"[{type(exc).__name__}]")
            break
    return [item[:500] for item in chain]


if __name__ == "__main__":
    raise SystemExit(main())
