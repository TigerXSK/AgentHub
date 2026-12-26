"""別的網站能不能放在 AgentHub 的「預覽網頁」裡。

很多網站（例如 YouTube、Google）不允許自己被放進別的網頁，瀏覽器會擋下來，而且網頁自己不會知道。
所以先問一次，只看回應的標頭，不讀內容。
"""
import re
import socket
import ssl
import urllib.error
import urllib.request

from .i18n import tr

AGENT = "Mozilla/5.0 (compatible; web preview)"


def allowed(headers, own):
    """own：AgentHub 自己的網址，例如 http://127.0.0.1:8765。"""
    rules = [r.split() for v in headers.get_all("Content-Security-Policy") or [] for part in v.split(",") for r in part.split(";")]
    lists = [r[1:] for r in rules if r and r[0].lower() == "frame-ancestors"]
    if lists:                    # 有寫這一條時，瀏覽器就不看 X-Frame-Options
        return all(any(_fits(x.lower(), own) for x in one) for one in lists)
    return not any(w.strip().lower() in ("deny", "sameorigin") for v in headers.get_all("X-Frame-Options") or [] for w in v.split(","))


def _fits(rule, own):
    scheme, host, port = re.match(r"(https?)://([^:/]+):?(\d*)", own).groups()
    if rule in ("*", scheme + ":"):
        return True
    m = re.fullmatch(r"(?:(\w+)://)?([^:/]+)(?::(\d+|\*))?/?", rule)
    if not m or m.group(1) not in (None, scheme):
        return False
    want = m.group(2)
    same = host == want or want == "*" or want.startswith("*.") and host.endswith(want[1:])
    return same and m.group(3) in ((None, "*", port) if port in ("", "80") else ("*", port))


def _up(ip, port):
    try:
        socket.create_connection((ip, port), 0.4).close()
        return True
    except OSError:
        return False


def look(url, own):
    """回傳 {ok, why}：ok 是能不能直接顯示；連不上時 why 是原因。"""
    if not re.match(r"https?://", url, re.I):
        return {"ok": False, "why": tr("這不像網址")}
    head = {"User-Agent": AGENT, "Accept": "text/html,*/*"}
    here = re.match(r"(https?://)(localhost(?::(\d+))?)(?=[/?#]|$)", url, re.I)
    if here:                     # Windows 會先試 IPv6，沒開的話要等兩秒；自己找出有回應的那一個
        port = int(here.group(3) or (443 if url[4:5] in "sS" else 80))
        ip = next((x for x in ("127.0.0.1", "::1") if _up(x, port)), "")
        if not ip:
            return {"ok": False, "why": tr("連不上")}
        url, head["Host"] = "%s%s:%d%s" % (here.group(1), "[::1]" if ":" in ip else ip, port, url[here.end():]), here.group(2)
    req = urllib.request.Request(url, headers=head)
    try:
        try:
            r = urllib.request.urlopen(req, timeout=6)
        except urllib.error.URLError as e:
            if not isinstance(getattr(e, "reason", None), ssl.SSLCertVerificationError):
                raise
            r = urllib.request.urlopen(req, timeout=6, context=ssl._create_unverified_context())      # 有些 Mac 的 Python 沒有憑證清單；這裡只看能不能嵌入，網頁還是由瀏覽器自己驗證
    except urllib.error.HTTPError as e:
        r = e                    # 404 之類的頁面，瀏覽器還是會顯示
    except (OSError, ValueError) as e:
        return {"ok": False, "why": str(getattr(e, "reason", e))[:200] or tr("連不上")}
    try:
        return {"ok": allowed(r.headers, own), "why": ""}
    finally:
        r.close()
