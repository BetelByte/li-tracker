"""Run from the repo root: python tests/browser/check-scene-pulse.py"""
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

browser = os.environ.get('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
if not browser:
    raise SystemExit('Set CHROMIUM to a Chromium executable')
with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    fixture = Path(__file__).with_name('scene-pulse.ts')
    subprocess.run(['bun', 'build', str(fixture), '--target=browser', '--outfile', str(tmp / 'test.js')], check=True)
    page = tmp / 'test.html'
    # Desktop Chromium can clamp its outer window width. Use an actual 320 CSS px browsing context.
    (tmp / 'mobile.html').write_text('<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><body><script src="test.js"></script>')
    page.write_text('''<!doctype html><meta charset="utf-8"><output></output>
      <script>onmessage=e=>{if(e.source===document.querySelector('iframe').contentWindow)document.querySelector('output').textContent=e.data}</script>
      <iframe src="mobile.html" style="width:320px;height:800px;border:0"></iframe>''')
    run = subprocess.run([browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking',
                          '--no-first-run', '--window-size=320,800', '--user-data-dir=' + str(tmp / 'profile'),
                          '--dump-dom', '--virtual-time-budget=5000', page.as_uri()], capture_output=True, text=True, timeout=60)
    match = re.search(r'<output>(.*?)</output>', run.stdout, re.S)
    if run.returncode or not match or match[1] != 'PASS':
        raise SystemExit(match[1] if match and match[1] else 'No browser result: ' + run.stderr[-1500:])
    print('PASS: 320px Scene Pulse actions, mode settings, chat switch, permission revocation, and disabled states')
