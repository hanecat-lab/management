"""実データ(JSON/CSV)のコミットを止める PreToolUse フック。

許可するファイルは .gitignore の「!」行で決める。exit 2 で実行を止める。
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = re.compile(r"\.(json|csv)$", re.I)


def git(*args, stdin=None):
    r = subprocess.run(["git", "-C", str(ROOT), *args], input=stdin,
                       capture_output=True, text=True, encoding="utf-8")
    return [p for p in r.stdout.split("\0") if p.strip()]


def not_allowed(paths):
    data = sorted({p.strip() for p in paths if DATA.search(p.strip())})
    if not data:
        return []
    return git("check-ignore", "--no-index", "-z", "--stdin", stdin="\0".join(data))


def main():
    command = json.load(sys.stdin).get("tool_input", {}).get("command", "")
    found = []
    if re.search(r"\bgit\b[^;&|\n]*\badd\b[^;&|\n]*\s(-[a-zA-Z]*f[a-zA-Z]*|--force)\b", command):
        found += git("ls-files", "-z", "-o", "-i", "--exclude-standard", "--", "*.json", "*.csv")
    if re.search(r"\bgit\b[^;&|\n]*\bcommit\b", command):
        found += not_allowed(git("diff", "--cached", "--name-only", "--diff-filter=AR", "-z"))
    if re.search(r"\bgit\b[^;&|\n]*\bpush\b", command):
        found += not_allowed(git("log", "HEAD", "--not", "--remotes", "--diff-filter=AR",
                                 "--name-only", "--format=", "-z"))
    if found:
        names = "\n".join("- " + p for p in sorted(set(found))[:10])
        print("実データの可能性がある JSON/CSV のため止めました:\n" + names +
              "\nアプリに必要なファイルなら、ユーザーに確認してから .gitignore に「!ファイル名」を足してください。",
              file=sys.stderr)
        return 2
    return 0


sys.exit(main())
