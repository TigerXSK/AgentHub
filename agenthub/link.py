"""組員之間的加密連線：自簽憑證、指紋驗證、邀請碼。

指揮台第一次開放組員加入時，在本機產生一張憑證；它的指紋寫在邀請碼裡。
組員連線時先比對指紋，不符就立刻斷線、什麼都不送，所以不需要向任何單位申請憑證，
同一個網路裡的其他人也沒辦法假冒或偷看。加密本身由 Python 內建的 ssl（OpenSSL）負責。
"""
import base64
import hashlib
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import threading
import time

from .paths import WINDOWS, write_private
from .i18n import tr

PROTOCOL = 1                 # 兩邊的 AgentHub 必須相同
PORT = 8766
_SMALL = [p for p in range(3, 2000, 2) if all(p % q for q in range(3, int(p ** 0.5) + 1, 2))]


class LinkError(RuntimeError):
    """可以直接顯示給使用者的連線錯誤。"""


# ---- 憑證 ----
def _is_prime(n):
    if any(n % p == 0 for p in _SMALL):
        return False
    d, r = n - 1, 0
    while d % 2 == 0:
        d, r = d // 2, r + 1
    for _ in range(40):          # Miller-Rabin
        x = pow(secrets.randbelow(n - 3) + 2, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = x * x % n
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits):
    while True:
        n = secrets.randbits(bits) | (3 << (bits - 2)) | 1
        if (n - 1) % 65537 and _is_prime(n):
            return n


def _tlv(tag, body):
    n = len(body)
    size = bytes([n]) if n < 128 else (lambda b: bytes([0x80 | len(b)]) + b)(n.to_bytes((n.bit_length() + 7) // 8, "big"))
    return bytes([tag]) + size + body


def _int(v):
    return _tlv(0x02, v.to_bytes(v.bit_length() // 8 + 1, "big"))


def _seq(*parts):
    return _tlv(0x30, b"".join(parts))


def _pem(name, der):
    b = base64.b64encode(der).decode()
    return "-----BEGIN %s-----\n%s\n-----END %s-----\n" % (name, "\n".join(b[i:i + 64] for i in range(0, len(b), 64)), name)


def make_cert():
    """產生 RSA-2048 自簽憑證，回傳 (憑證 PEM, 私鑰 PEM)。"""
    p, q, e = _prime(1024), _prime(1024), 65537
    while p == q:
        q = _prime(1024)
    n, phi = p * q, (p - 1) * (q - 1)
    d = _inverse(e, phi)
    key = _seq(_int(0), _int(n), _int(e), _int(d), _int(p), _int(q), _int(d % (p - 1)), _int(d % (q - 1)), _int(_inverse(q, p)))
    null = b"\x05\x00"
    sha_rsa = _seq(bytes.fromhex("06092a864886f70d01010b"), null)
    rsa = _seq(bytes.fromhex("06092a864886f70d010101"), null)
    name = _seq(_tlv(0x31, _seq(bytes.fromhex("0603550403"), _tlv(0x0c, b"AgentHub"))))

    def when(years):
        t = time.gmtime(time.time() - 86400)
        return _tlv(0x18, time.strftime("%%04d%m01000000Z", t).encode() % (t.tm_year + years))
    pub = _seq(rsa, _tlv(0x03, b"\x00" + _seq(_int(n), _int(e))))
    tbs = _seq(_tlv(0xa0, _int(2)), _int(secrets.randbits(120) | 1), sha_rsa, name, _seq(when(0), when(30)), name, pub)
    info = _seq(_seq(bytes.fromhex("0609608648016503040201"), null), _tlv(0x04, hashlib.sha256(tbs).digest()))
    padded = b"\x00\x01" + b"\xff" * (256 - 3 - len(info)) + b"\x00" + info
    sig = pow(int.from_bytes(padded, "big"), d, n).to_bytes(256, "big")
    return _pem("CERTIFICATE", _seq(tbs, sha_rsa, _tlv(0x03, b"\x00" + sig))), _pem("RSA PRIVATE KEY", key)


def _inverse(a, m):
    old, new, x, y = a, m, 1, 0
    while new:
        k = old // new
        old, new, x, y = new, old - k * new, y, x - k * y
    return x % m


def ensure_cert(data):
    """回傳 (憑證檔, 私鑰檔, 指紋)；沒有就產生一張。換了憑證，組員就得重新加入，所以不會自動更新。"""
    cert, key = data / "team-cert.pem", data / "team-key.pem"
    if not (cert.exists() and key.exists()):
        c, k = make_cert()
        write_private(key, k)
        write_private(cert, c)
    return cert, key, hashlib.sha256(ssl.PEM_cert_to_DER_cert(cert.read_text(encoding="ascii"))).hexdigest()


def server_context(cert, key):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(str(cert), str(key))
    return ctx


# ---- 連線 ----
SYSTEM_CA = ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt")


def web_context():
    """驗證一般網站的憑證。有些 Mac 的 Python（從 python.org 裝的）沒有附憑證清單，改用系統自己的那一份。"""
    ctx = ssl.create_default_context()
    if not ctx.get_ca_certs():
        for f in SYSTEM_CA:
            try:
                ctx.load_verify_locations(f)
                break
            except OSError:         # 沒有這個檔案，或讀不懂
                pass
    return ctx


class Connection(http.client.HTTPConnection):
    """只和指紋相符的指揮台說話的 HTTPS 連線。

    host 寫成 https://網址 時，代表對方透過公開網址（例如 Cloudflare Tunnel）連線：
    那裡的憑證不是我們發的，改用一般網站的方式驗證網址。
    """

    def __init__(self, host, port, fingerprint, timeout=30, connect_timeout=6):
        self.public = host.startswith("https://")
        super().__init__(host[8:] if self.public else host, port, timeout=connect_timeout)
        self.fingerprint, self.after = fingerprint, timeout

    def connect(self):
        super().connect()
        if self.public:
            try:
                self.sock = web_context().wrap_socket(self.sock, server_hostname=self.host)
            except (OSError, ValueError):
                self.close()
                raise
            self.sock.settimeout(self.after)
            return
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE     # 改用下面的指紋比對，比名稱驗證更嚴格
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        try:
            self.sock = ctx.wrap_socket(self.sock)
            got = hashlib.sha256(self.sock.getpeercert(True) or b"").hexdigest()
        except (OSError, ValueError):
            self.close()
            raise
        if not secrets.compare_digest(got, self.fingerprint):
            self.close()
            raise LinkError(tr("對方的身分和邀請碼不符，已停止連線。請向開團隊的人要一份新的邀請。"))
        self.sock.settimeout(self.after)


def reach(addrs, fingerprint, timeout=6):
    """同時試所有位址，回傳第一個連得上又身分相符的 (host, port)。"""
    got, wrong, left, cond = [], [], [len(addrs)], threading.Condition()

    def attempt(addr):
        c, ok = None, False
        try:
            c = Connection(addr[0], addr[1], fingerprint, connect_timeout=timeout)
            c.connect()
            ok = True
        except LinkError as e:
            wrong.append(e)
        except ssl.SSLCertVerificationError:
            wrong.append(LinkError(tr("這台電腦沒辦法確認「%s」的憑證，已停止連線。請先看電腦的日期和時間對不對，再換一個網路試試。") % addr[0][8:]))
        except (OSError, ValueError):       # ValueError：位址裡有不合法的字
            pass
        finally:
            if c:
                c.close()
        with cond:
            left[0] -= 1
            if ok:
                got.append(addr)
            cond.notify()
    for a in addrs:
        threading.Thread(target=attempt, args=(a,), daemon=True).start()
    with cond:
        cond.wait_for(lambda: got or not left[0], timeout + 2)
        if got:
            return got[0]
    if wrong:
        raise wrong[0]
    raise LinkError(tr("連不到對方的電腦。請確認他的 AgentHub 開著。你們不在同一個網路的話，請他打開「從任何地方加入」，再給你一份新的邀請。"))


def addresses():
    """這台電腦的 IPv4 位址，最可能連得到的排前面；最後附上電腦名稱，換了 IP 也許還找得到。"""
    out = []

    def add(ip):
        if ip and not ip.startswith(("127.", "169.254.", "0.")) and ip not in out:
            out.append(ip)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))         # 只是問系統會走哪張網卡，不會真的送出資料
        add(s.getsockname()[0])
    except OSError:
        pass
    finally:
        s.close()
    try:
        for r in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            add(r[4][0])
    except OSError:
        pass
    if not WINDOWS and shutil.which("ip"):
        try:
            r = subprocess.run(["ip", "-o", "-4", "addr"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, timeout=5)
            for ip in re.findall(r"inet (\d+\.\d+\.\d+\.\d+)", r.stdout.decode("utf-8", "replace")):
                add(ip)
        except (OSError, subprocess.TimeoutExpired):
            pass
    host = socket.gethostname()
    if re.fullmatch(r"[A-Za-z0-9-]+", host) and host.lower() != "localhost":
        out += [host, host + ".local"]
    return out


def parse_address(text, port=PORT):
    """使用者輸入的「主機」、「主機:埠」或 https:// 開頭的公開網址。"""
    m = re.fullmatch(r"\s*(https://[A-Za-z0-9.-]+)(?::(\d{1,5}))?/?\s*", text or "")
    if m:
        return m.group(1).lower(), int(m.group(2) or 443)
    m = re.fullmatch(r"\s*([A-Za-z0-9._-]+)(?::(\d{1,5}))?\s*", text or "")
    if not m or not 0 < int(m.group(2) or port) < 65536:
        raise LinkError(tr("位址的格式不對，請填像 192.168.1.20 或 192.168.1.20:8766"))
    return m.group(1), int(m.group(2) or port)


def show_address(a):
    return a[0] if a[0].startswith("https://") and a[1] == 443 else "%s:%d" % tuple(a)


# ---- 邀請碼 ----
_LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ"      # 去掉容易看錯的 0O1IL 與 U


def new_passcode():
    """人可以輸入的通行碼，約 78 位元的亂數。"""
    return "-".join("".join(secrets.choice(_LETTERS) for _ in range(4)) for _ in range(4))


def plain(code):
    """通行碼不分大小寫，也不管有沒有打連字號。"""
    return re.sub(r"[^0-9A-Z]", "", str(code or "").upper())[:64]


def encode_invite(name, addrs, fingerprint, secret, who=""):
    """who：這份邀請是給團隊裡哪一個人的（他要把自己的 agent 帶進來），新加入的人留空。"""
    raw = json.dumps({"v": PROTOCOL, "n": name, "a": [show_address(a) for a in addrs], "t": secret,
                      "f": base64.b64encode(bytes.fromhex(fingerprint)).decode(), **({"w": who} if who else {})}, ensure_ascii=False, separators=(",", ":"))
    return "AH-" + base64.urlsafe_b64encode(raw.encode("utf-8")).decode().rstrip("=")


def decode_invite(text):
    """從使用者貼上的內容找出邀請碼；整段訊息一起貼上也可以。"""
    m = re.search(r"AH-([A-Za-z0-9_-]{60,})", re.sub(r"\s+(?=[A-Za-z0-9_-]{20,})", "", text or "") if "AH-" in (text or "") else "")
    try:
        raw = m.group(1)
        d = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode("utf-8"))
        out = {"v": int(d["v"]), "name": str(d["n"])[:30], "addrs": [parse_address(a) for a in d["a"]][:30],
               "secret": str(d["t"]), "who": str(d.get("w") or "")[:20], "fingerprint": base64.b64decode(d["f"]).hex()}
        if len(out["fingerprint"]) != 64:
            raise ValueError
    except (AttributeError, ValueError, KeyError, TypeError, LinkError):
        raise LinkError(tr("這不是有效的邀請碼。請把對方給你的整段文字貼上。"))
    if out["v"] != PROTOCOL:
        raise LinkError(tr("你和對方的 AgentHub 版本不同，請兩邊都更新到最新版。"))
    return out
