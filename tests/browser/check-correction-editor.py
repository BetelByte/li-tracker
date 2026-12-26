"""Run from the repo root: python tests/browser/check-correction-editor.py"""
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
    fixture = Path(__file__).with_name('correction-editor.tsx')
    subprocess.run(['bun', 'build', str(fixture), '--target=browser', '--outfile', str(tmp / 'test.js')], check=True)
    page = tmp / 'test.html'
    page.write_text('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><script src="test.js"></script>')
    run = subprocess.run([browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking',
                          '--no-first-run', '--window-size=320,800', '--user-data-dir=' + str(tmp / 'profile'),
                          '--dump-dom', '--virtual-time-budget=5000', page.as_uri()], capture_output=True, text=True, timeout=60)
    match = re.search(r'<output>(.*?)</output>', run.stdout, re.S)
    if run.returncode or not match or match[1] != 'PASS':
        raise SystemExit(match[1] if match and match[1] else 'No browser result: ' + run.stderr[-1500:])
    print('PASS: narrow correction editor')
