"""Run from the repository root: python tests/browser/check-scan-controls.py
Uses the local mock host and a temporary Chromium profile. No server is needed.
"""
import html
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

browser = os.environ.get('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
if not browser:
    raise SystemExit('Set CHROMIUM to a Chromium executable')
preview = Path(__file__).resolve().parents[2] / 'preview'
with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    subprocess.run(['bun', 'build', str(preview / 'main.ts'), '--target=browser', '--outfile', str(tmp / 'fixture.js')], check=True)
    check = (preview / 'scan-check.js').read_text().replace('export async function', 'async function')
    page = (preview / 'index.html').read_text().replace('type="module" src="bundle.js"', 'src="fixture.js"')
    page = page.replace('</body>', '<script>' + check + '\ncheckScan().then(r=>parent.postMessage(r,"*"),e=>parent.postMessage({error:e.message},"*"));</script></body>')
    (tmp / 'fixture.html').write_text(page)
    run = tmp / 'index.html'
    run.write_text('<output></output><script>const reports=[]; onmessage=e=>{reports.push(e.data);document.querySelector("output").textContent=JSON.stringify(reports)}</script>' +
                   ''.join(f'<iframe width="{w}" height="800" src="fixture.html?scan"></iframe>' for w in [320, 390]))
    result = subprocess.run([browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking',
                             '--no-first-run', '--user-data-dir=' + str(tmp / 'profile'), '--dump-dom', '--virtual-time-budget=3000',
                             run.as_uri()], capture_output=True, text=True, timeout=60)
    match = re.search(r'<output>(.*?)</output>', result.stdout, re.S)
    reports = json.loads(html.unescape(match[1])) if match and match[1] else []
    if result.returncode or sorted((r.get('viewport', 0), r.get('commands', 0)) for r in reports) != [(320, 2), (390, 2)]:
        raise SystemExit(f'FAIL: {reports!r} {result.stderr[-1000:]}')
    print('PASS: scan controls, stale events, recovery, elapsed status and header bounds at 320 and 390 px')
