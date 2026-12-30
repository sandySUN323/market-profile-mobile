#!/usr/bin/env python3
"""Temporary diagnostic: find a GitHub-runner-friendly discovery source."""

from __future__ import annotations

import base64
import gzip
import html
import http.cookiejar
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
    probe_sogou_wechat()
    return 0


def probe_sogou_wechat() -> None:
    ua = (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0"
    )
    common = {
        "User-Agent": ua,
        "Accept": (
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,"
            "image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7"
        ),
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Accept-Encoding": "gzip",
        "sec-ch-ua": '"Chromium";v="142", "Microsoft Edge";v="142", "Not?A_Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": "1",
    }
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    search_url = (
        "https://weixin.sogou.com/weixin?type=2&s_from=input&query="
        + urllib.parse.quote(f'"{TITLE}"')
        + "&ie=utf8&page=1&_sug_=n&_sug_type_="
    )
    for name, url, referer in [
        ("home", "https://weixin.sogou.com/", ""),
        ("search", search_url, "https://weixin.sogou.com/"),
    ]:
        headers = dict(common)
        if referer:
            headers["Referer"] = referer
        request = urllib.request.Request(url, headers=headers)
        try:
            with opener.open(request, timeout=20) as response:
                raw = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                page = raw.decode("utf-8", "replace")
                final = response.geturl()
                error = ""
                status = response.status
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            if exc.headers.get("Content-Encoding") == "gzip" and raw:
                raw = gzip.decompress(raw)
            page = raw.decode("utf-8", "replace")
            final = exc.geturl()
            error = f"HTTP {exc.code}"
            status = exc.code
        except Exception as exc:
            page, final, error, status = "", "", f"{type(exc).__name__}: {exc}", 0
        print(
            f"SOGOU_WECHAT_{name}: status={status} final={final[:160]} "
            f"bytes={len(page.encode('utf-8'))} title_hits={page.count(TITLE)} "
            f"account_hits={page.count(ACCOUNT)} cookies={[c.name for c in jar]} "
            f"result_cards={page.count('result-card')} error={error}",
            flush=True,
        )
        if name != "search" or not page:
            continue
        links = _links(page)
        print("SOGOU_WECHAT_LINKS", len(links), flush=True)
        for link in links[:6]:
            print("  LINK", link[:300], flush=True)
        article_url = next((link for link in links if link.startswith("http")), "")
        if not article_url:
            preview = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
            preview = re.sub(r"<[^>]+>", " ", preview)
            print("  PREVIEW", re.sub(r"\s+", " ", html.unescape(preview)).strip()[:700], flush=True)
            return
        article_headers = dict(common)
        article_headers["Referer"] = "https://weixin.sogou.com/"
        try:
            with opener.open(urllib.request.Request(article_url, headers=article_headers), timeout=30) as response:
                raw = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                text = raw.decode("utf-8", "replace")
                print(
                    f"SOGOU_ARTICLE_FETCH: status={response.status} final={response.geturl()[:180]} "
                    f"bytes={len(text)} js_content={text.count('js_content')} "
                    f"title_hits={text.count(TITLE)} captcha={'wappoc_appmsgcaptcha' in response.geturl()}",
                    flush=True,
                )
        except Exception as exc:
            print("SOGOU_ARTICLE_FETCH_FAIL", type(exc).__name__, str(exc)[:200], flush=True)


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
