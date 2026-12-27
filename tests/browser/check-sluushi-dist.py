"""Dock interaction checks and shared Chromium session. Run directly for a local dist build."""
import json
import os
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, Request

HERE = Path(__file__).resolve().parent
FOX = '.lit-sluushi-launcher'
COMPASS = '.lit-compass'
FOX_KEY = 'li-tracker:sluushi-launcher-position'
COMPASS_KEY = 'li-tracker:journal-compass-position'


@contextmanager
def session():
    browser = os.getenv('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser') or shutil.which('headless_shell')
    if not browser or not shutil.which('chromedriver'):
        raise SystemExit('Install local Chromium and matching chromedriver. Set CHROMIUM to the browser path.')
    with tempfile.TemporaryDirectory() as profile:
        driver = subprocess.Popen(['chromedriver', '--port=0'], stdout=subprocess.PIPE, text=True)
        try:
            for line in driver.stdout:
                if 'started successfully on port' in line:
                    base = 'http://127.0.0.1:' + line.split()[-1].strip('.')
                    break
            else:
                raise RuntimeError('chromedriver did not start')
            local = build_opener(ProxyHandler({}))

            def call(path, data=None, method='POST'):
                req = Request(base + path, method=method, headers={'Content-Type': 'application/json'},
                              data=json.dumps(data).encode() if data is not None else None)
                try:
                    with local.open(req, timeout=20) as res:
                        return json.load(res)['value']
                except HTTPError as e:
                    raise RuntimeError(json.load(e)['value']['message']) from e

            args = ['--headless', '--remote-debugging-pipe', '--disable-gpu', '--disable-dev-shm-usage', '--no-proxy-server',
                    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + profile]
            if os.getuid() == 0 or 'com.termux' in os.getenv('PREFIX', ''):
                args.append('--no-sandbox')
            opts = {'binary': browser, 'args': args}
            sid = '/session/' + call('/session', {'capabilities': {'alwaysMatch': {'goog:chromeOptions': opts}}})['sessionId']
            try:
                yield lambda path, data: call(sid + path, data)
            finally:
                call(sid, method='DELETE')
        finally:
            driver.terminate()
            driver.wait(timeout=5)


def run(call, origin, width):
    def js(code, *args):
        return call('/execute/sync', {'script': code, 'args': args})

    def cdp(cmd, **params):
        return call('/goog/cdp/execute', {'cmd': cmd, 'params': params})

    def wait(expr):
        for _ in range(80):
            ok, errors = js('return [!!(' + expr + '),window.fixture?.errors]')
            assert not errors, errors
            if ok:
                return
            time.sleep(.025)
        raise AssertionError('Timed out: ' + expr)

    def box(selector):
        bounds = js('return document.querySelector(arguments[0])?.getBoundingClientRect().toJSON()', selector)
        assert bounds and bounds['width'] and bounds['height'], f'Missing {selector}'
        return bounds

    def hit(selector):
        b = box(selector)
        x, y = b['x'] + b['width']/2, b['y'] + b['height']/2
        assert js('return document.querySelector(arguments[0]).contains(document.elementFromPoint(arguments[1],arguments[2]))', selector, x, y), f'Covered: {selector} at {x},{y}'
        return x, y

    def touch(selector, end=None):
        x, y = hit(selector)
        cdp('Input.dispatchTouchEvent', type='touchStart', touchPoints=[{'x': x, 'y': y}])
        if end:
            cdp('Input.dispatchTouchEvent', type='touchMove', touchPoints=[{'x': end[0], 'y': end[1]}])
        cdp('Input.dispatchTouchEvent', type='touchEnd', touchPoints=[])

    def click(selector):
        hit(selector)
        el = call('/element', {'using':'css selector', 'value':selector})
        call('/element/' + el['element-6066-11e4-a52e-4f735466cecf'] + '/click', {})

    def point(selector):
        b = box(selector)
        return (b['x'], b['y'])

    def at(selector, expected):
        actual = point(selector)
        assert all(abs(a-b) <= 1 for a, b in zip(actual, expected)), f'{selector}: got {actual}, expected {expected}'

    def stored(key):
        return js('return JSON.parse(localStorage.getItem(arguments[0]))', key)

    def home(selector):
        js('document.querySelector(arguments[0]).focus()', selector)
        call('/actions', {'actions': [{'type': 'key', 'id': 'keyboard', 'actions': [
            {'type': 'keyDown', 'value': '\ue011'}, {'type': 'keyUp', 'value': '\ue011'}]}]})



    cdp('Emulation.setDeviceMetricsOverride', width=width, height=720, deviceScaleFactor=1, mobile=True)
    cdp('Emulation.setTouchEmulationEnabled', enabled=True)
    call('/url', {'url': origin + '/?installed'})
    wait('window.fixture?.ready')
    js('localStorage.clear(); fixture.remount()')
    assert js('return innerWidth') == width
    fb, cb = box(FOX), box(COMPASS)
    fox0, compass0 = point(FOX), point(COMPASS)
    assert fb['width'] == fb['height'] and fb['width'] >= 44, fb
    for s, b in [(FOX, fb), (COMPASS, cb)]:
        hit(s)
        assert b['left'] >= 0 and b['right'] <= width and b['top'] >= 40 and b['bottom'] <= box('#composer')['top'], b
    assert fb['left'] >= cb['right'] or cb['left'] >= fb['right'] or fb['bottom'] <= cb['top'] or cb['bottom'] <= fb['top'], 'Launchers overlap on mount'


    touch(FOX)
    wait('fixture.state().tabId === "sluushi"')
    assert js('return fixture.opens()') == 1, 'A tap must open the companion once'

    js('fixture.close()')

    touch(FOX, (width*.78, 340))
    fox1 = point(FOX)
    fsave = stored(FOX_KEY)
    assert not js('return fixture.state().open') and abs(fox1[1]-fox0[1]) > 50 and fsave and stored(COMPASS_KEY) is None, 'Fox drag must move only the fox, without opening a tab'
    at(COMPASS, compass0)
    touch(COMPASS, (width*.33, 190))
    compass1 = point(COMPASS)
    csave = stored(COMPASS_KEY)
    assert not js('return fixture.state().open') and abs(compass1[1]-compass0[1]) > 50 and csave and stored(FOX_KEY) == fsave, 'Compass drag changed the wrong state'
    at(FOX, fox1)
    for pos in [fsave, csave]:
        assert all(0 < pos[k] < 1 for k in ('x', 'y')), f'Expected stored fractions: {pos}'
    js('fixture.remount()')
    at(FOX, fox1); at(COMPASS, compass1)

    # Keep both buttons in the chat when the device rotates. Stored fractions do not change.
    cdp('Emulation.setDeviceMetricsOverride', width=720, height=width, deviceScaleFactor=1, mobile=True)
    wait('document.querySelector(".lit-sluushi-launcher").getBoundingClientRect().bottom <= document.querySelector("#composer").getBoundingClientRect().top')
    hit(FOX); hit(COMPASS)
    assert stored(FOX_KEY) == fsave and stored(COMPASS_KEY) == csave
    cdp('Emulation.setDeviceMetricsOverride', width=width, height=720, deviceScaleFactor=1, mobile=True)
    wait(f'Math.abs(document.querySelector(".lit-sluushi-launcher").getBoundingClientRect().y - {fox1[1]}) < 1')

    # Drive both axes past the available chat area. The composer must stay usable.
    touch(FOX, (width-1, 718))
    b = box(FOX)
    assert abs(b['right']-width) <= 1 and 0 <= box('#composer')['top']-b['bottom'] < 20, b
    js('document.querySelector("#composer").style.height="180px"')
    wait('document.querySelector(".lit-sluushi-launcher").getBoundingClientRect().bottom <= document.querySelector("#composer").getBoundingClientRect().top')
    click('#composer')
    wait('document.activeElement.id === "composer" && document.activeElement.value === "Keep this draft"')
    js('document.activeElement.blur(); document.querySelector("#composer").style.height="64px"')
    touch(FOX, (0, 0))
    b = box(FOX)
    assert abs(b['left']) <= 1 and 40 <= b['top'] < 60, b
    home(FOX)
    at(FOX, fox0); at(COMPASS, compass1)
    assert stored(COMPASS_KEY) == csave, 'Home on the fox changed the compass key'
    touch(FOX, (width*.72, 280))
    click(FOX)
    wait('fixture.state().tabId === "sluushi"')
    click('.lit-sluushi [data-settings]')
    js('Array.from(document.querySelectorAll(".lit-sluushi button")).find(b => b.textContent === "Reset Sluushi button position").click()')
    js('fixture.close(); fixture.remount()')
    at(FOX, fox0); at(COMPASS, compass1)
    home(COMPASS)
    at(COMPASS, compass0); at(FOX, fox0)

    js('fixture.enableChoices()')
    wait('document.querySelector(".lit-choices-chip")')
    click('.lit-choices-chip')
    wait('document.querySelector(".lit-choices-tray .lit-choice")')
    hit('.lit-choices-tray .lit-choice'); click('.lit-choices-chip')
    wait('!document.querySelector(".lit-choices-tray")')
    hit(FOX); hit(COMPASS)
    js('document.querySelector(".lit-sluushi-launcher img").src = "data:image/png;base64,AA=="')
    wait('document.querySelector(".lit-sluushi-launcher img").hidden')
    assert js('return document.querySelector(".lit-sluushi-launcher").innerText.trim()') == 'S'
    assert js('return document.querySelector(".lit-sluushi-launcher").ariaLabel') == 'Open Sluushi'
    assert not js('return fixture.errors.length'), js('return fixture.errors')
    print(f'PASS: {width}px independent dock positions, bounds, Home, remount, composer, choices and accessible PNG fallback.')


if __name__ == '__main__':
    import runpy
    runpy.run_path(str(HERE/'check-sluushi-host.py'), run_name='__main__')
