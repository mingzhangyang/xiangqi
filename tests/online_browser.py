"""Run after npm run build. Uses an isolated local Node service and database."""
import os
import subprocess
import tempfile
import time
from urllib.request import urlopen
from browser import button, cell, snap, sync_playwright, expect

port = os.getenv('YIJING_TEST_PORT', '3142')
url = 'http://127.0.0.1:' + port


def start():
    server = subprocess.Popen(['node', 'server.ts'], env=dict(os.environ, PORT=port,
                              YIJING_DB=folder + '/test.sqlite'))
    for _ in range(80):
        if server.poll() is not None:
            raise RuntimeError('server failed')
        try:
            with urlopen(url) as response:
                if response.status == 200:
                    return server
        except OSError:
            time.sleep(.1)
    server.terminate()
    raise RuntimeError('not ready')


def visit(w=1440, h=900, dest=url, context=None):
    p = (context or browser.new_context(viewport=dict(width=w,height=h),has_touch=w<1000)).new_page()
    p.set_default_timeout(7000)
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(dest)
    p.wait_for_selector('.board')
    return p


def click(p, name):
    button(p, name).click()


def play(p, other, src, dst):
    cell(p, src).click()
    cell(p, dst).click()
    other.wait_for_selector(f'[data-index="{dst}"].landed')


def recovery():
    global server
    a=visit()
    for label in ['新对局','好友对弈','创建棋室']:
        click(a,label)
    button(a,'复制邀请链接').wait_for()
    snap(a,'waiting')
    b=visit(390,844,a.url)
    expect(a.locator('dialog')).to_have_count(0)
    play(a,b,70,67)
    b.reload()
    b.wait_for_selector('[data-index="67"].landed')
    snap(b,'seated')
    b.context.set_offline(True)
    expect(b.locator('.limit')).to_contain_text('断开')
    expect(a.locator('.limit')).to_contain_text('离线')
    b.context.set_offline(False)
    expect(b.locator('.limit')).to_contain_text('已重连')
    play(b,a,7,24)
    server.kill()
    server.wait()
    expect(a.locator('.limit')).to_contain_text('重连')
    server=start()
    expect(a.locator('.limit')).to_contain_text('已重连')
    expect(b.locator('.limit')).to_contain_text('已重连')
    c=visit(dest=a.url,context=a.context)
    expect(a.locator('dialog')).to_contain_text('另一个页面')
    play(c,b,82,65)
    d=visit(dest=c.url)
    expect(d.locator('dialog')).to_contain_text('已满')
    click(c,'认输')
    click(c,'确认认输')
    expect(b.locator('dialog')).to_contain_text('认输')
    for p in [a,b,c,d]: p.close()
    print('Recovery passed',flush=True)


with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    errors=[]
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
    server=start()
    try:
        recovery()
        assert not errors, errors
    finally:
        server.terminate()
        server.wait()
        browser.close()
