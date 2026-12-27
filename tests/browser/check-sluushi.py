"""Run from the repo root: python tests/browser/check-sluushi.py
Use --wire for one UI/service integration check instead of the layout tests.
Set CHROMIUM to override the local Chromium executable. No server is required.
"""
import argparse
import os
import re
import shutil
import subprocess
import tempfile
from html import unescape
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--wire', action='store_true', help='Connect the real companion UI and service to a mock host')
args = parser.parse_args()

browser = (os.environ.get('CHROMIUM') or shutil.which('chromium') or
           shutil.which('chromium-browser') or shutil.which('headless_shell'))
if not browser:
    raise SystemExit('Set CHROMIUM to a local Chromium executable')

with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    fixture = Path(__file__).with_name('sluushi-wire.ts' if args.wire else 'sluushi.ts')
    subprocess.run(['bun', 'build', str(fixture), '--target=browser',
                    '--outfile', str(tmp / 'test.js')], check=True)
    (tmp / 'mobile.html').write_text('''<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file:; style-src 'unsafe-inline'; img-src data:">
      <style>body{margin:0}</style><body><script src="test.js"></script>''')
    page = tmp / 'test.html'
    template = '''<!doctype html><meta charset="utf-8"><output></output>
      <script>onmessage=e=>{if(e.source===document.querySelector('iframe').contentWindow)document.querySelector('output').textContent=e.data}</script>
      <iframe src="mobile.html" style="width:WIDTHpx;height:800px;border:0"></iframe>'''
    flags = ['--headless', '--disable-gpu', '--disable-dev-shm-usage',
             '--disable-background-networking', '--no-first-run', '--no-proxy-server',
             '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + str(tmp / 'profile')]
    if os.getuid() == 0 or 'com.termux' in os.environ.get('PREFIX', ''):
        flags.append('--no-sandbox')  # Required for local Chromium on these hosts.
    for width in ((800,) if args.wire else (320, 390, 1280)):
        page.write_text(template.replace('WIDTH', str(width)))
        run = subprocess.run([browser, *flags, '--dump-dom', '--virtual-time-budget=5000', page.as_uri()],
                         capture_output=True, text=True, timeout=60)
        match = re.search(r'<output>(.*?)</output>', run.stdout, re.S)
        if run.returncode or not match or match[1] != 'PASS':
            reason = unescape(match[1]) if match and match[1] else 'No browser result'
            raise SystemExit(f'{width}px: {reason}\n{run.stderr[-1500:]}')
        print('PASS: Sluushi UI and service message channel' if args.wire else f'PASS: Sluushi companion at {width}px')
