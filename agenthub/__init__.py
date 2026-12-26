"""AgentHub：多 AI agent 指揮台。只用 Python 標準函式庫。"""
__version__ = "1.10.4"

import sys

if sys.version_info < (3, 8):
    sys.exit("AgentHub needs Python 3.8 or later; this is %d.%d. 需要 Python 3.8 以上。" % sys.version_info[:2])

REPO = "https://github.com/TigerXSK/AgentHub-plugin"      # 公開的那一份：組員的 agent 從這裡抓
