"""Run after npm run build. Runs a local Node or Workers service in a temporary directory."""
import os
import sys
import json
import sqlite3
import subprocess
import signal
from pathlib import Path
import tempfile
import time
from urllib.request import urlopen
from browser import button, cell, snap, sync_playwright, expect

cloudflare = os.getenv('YIJING_CF') == '1'
port = os.getenv('YIJING_TEST_PORT', '3142')
remote = ''
if '--smoke' in sys.argv:
    remote = os.getenv('YIJING_STAGING_URL', '').rstrip('/')
    if not remote.startswith(('https://','http://127.0.0.1:', 'http://localhost:')):
        raise SystemExit('Set YIJING_STAGING_URL to your HTTPS staging origin or localhost')
url = remote or 'http://127.0.0.1:' + port


def start():
    cmd = ['node', 'server.ts']
    if cloudflare:
        cmd = ['node_modules/.bin/wrangler', 'dev', '--local', '--env', 'staging',
               '--ip', '127.0.0.1', '--port', port, '--persist-to', folder]
    server = subprocess.Popen(cmd, start_new_session=True,
                              env=dict(os.environ, PORT=port, WRANGLER_SEND_METRICS='false',
                                       YIJING_DB=folder + '/test.sqlite'))
    for _ in range(200):
        if server.poll() is not None:
            raise RuntimeError('server failed')
        try:
            with urlopen(url) as response:
                if response.status == 200:
                    return server
        except OSError:
            time.sleep(.1)
    stop(server)
    raise RuntimeError('not ready')


def stop(proc, hard=False):
    os.killpg(proc.pid, signal.SIGKILL if hard else signal.SIGTERM)
    proc.wait(timeout=10)


def visit(w=1440, h=900, dest=url, context=None):
    p = (context or browser.new_context(viewport=dict(width=w,height=h),has_touch=w<1000)).new_page()
    p.set_default_timeout(14000)
    p.add_init_script("""window.WebSocket=class extends WebSocket {
        constructor(...args){
          super(...args)
          window.connection=this
          this.addEventListener('message',e=>{
             if(e.data==='pong')return
             const frame=JSON.parse(e.data)
             if(frame.game)window.state=frame
          })
        }
    }""")
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(dest)
    p.wait_for_selector('.board')
    return p


def click(p, name):
    p.get_by_role('button',name=name,exact=True).or_(p.get_by_role('switch',name=name,exact=True)).click()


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
    # A second drop must replace the previous notice, then announce recovery again.
    b.context.set_offline(True)
    expect(b.locator('.limit')).to_contain_text('断开',timeout=1500)
    b.context.set_offline(False)
    expect(b.locator('.limit')).to_contain_text('已重连')
    play(b,a,7,24)
    stop(server,hard=True)
    expect(a.locator('.limit')).to_contain_text('重连')
    server=start()
    for p in [a,b]:
        expect(p.locator('.limit')).to_contain_text('已重连', timeout=16000)
    c=visit(context=a.context)
    button(c,'回到棋桌').wait_for()
    expect(button(c,'修习')).to_be_disabled()
    click(c,'回到棋桌')
    expect(a.locator('dialog')).to_contain_text('另一个页面')
    # Workers reject the old page before the new one receives its first frame.
    c.wait_for_function('window.state')
    old=c.evaluate("({gameId:state.game.id,rev:state.rev})")
    play(c,b,82,65)
    # Old revisions must not affect the game, even for resignation.
    c.evaluate("m=>connection.send(JSON.stringify({...m,resign:true}))",old)
    expect(c.locator('.limit')).to_contain_text('操作未生效')
    d=visit(dest=c.url)
    expect(d.locator('dialog')).to_contain_text('已满')
    click(c,'认输')
    click(c,'确认认输')
    expect(b.locator('dialog')).to_contain_text('认输')
    for p in [a,b,c,d]: p.close()
    print('Recovery passed',flush=True)



def matching():
    a=visit()
    b=visit(390,844)
    for p in [a,b]:
        click(p,'棋馆')
        click(p,'5 分钟')
    snap(a,'hall')
    snap(b,'hall-mobile')
    click(a,'开始匹配')
    expect(a.locator('.seeking h3')).to_have_text('静候棋友')
    click(b,'每手加 3 秒')
    click(b,'开始匹配')
    expect(b.locator('.seeking h3')).to_have_text('静候棋友')
    snap(b,'match')
    assert not b.evaluate("document.cookie.includes('yj_session')")
    click(a,'取消匹配')
    click(a,'每手加 3 秒')
    click(a,'开始匹配')
    for p in [a,b]:
        expect(p.locator('.mode')).to_contain_text('匹配对弈')
        expect(button(p,'提示')).to_have_count(0)
        expect(button(p,'邀请')).to_have_count(0)
    assert a.url == b.url
    red,black=(a,b) if '我' in a.locator('.player.active').inner_text() else (b,a)
    play(red,black,70,67)
    play(black,red,7,24)
    snap(a,'matched')
    for label in ['和棋','发送提议']: click(a,label)
    click(b,'同意和棋')
    click(b,'换先再来一局')
    click(a,'接受重赛')
    # After swapping, play to a legal double-cannon mate.
    for i,(src,dst) in enumerate([(70,67),(0,9),(67,31),(1,20),(64,37),(2,18),(37,40)]):
        p,q=(black,red) if i%2==0 else (red,black)
        play(p,q,src,dst)
    for p in [a,b]:
        expect(p.locator('dialog')).to_contain_text('绝杀')
        assert p.evaluate('state.game.result.winner')==1
    snap(a,'mate')
    with b.expect_download() as item:
        click(b,'保存棋谱')
    record=json.loads(item.value.path().read_text())
    assert len(record['moves'])==7 and record['result']['reason']=='绝杀'
    assert not {'watch','token','seats','shared'} & set(record)
    a.close()
    b.close()
    print('Matching passed',flush=True)


def gallery():
    a=visit()
    access='凭链接' if remote else '公开'
    for label in ['棋馆','邀请好友','红先',access]: click(a,label)
    snap(a,'create')
    click(a,'创建棋室')
    button(a,'复制邀请链接').wait_for()
    snap(a,'invitation')
    b=visit(390,844)
    click(b,'棋馆')
    b.get_by_label('房间号或邀请链接').fill(a.url.split('=')[-1])
    click(b,'入座')
    expect(a.locator('dialog')).to_have_count(0)
    c=visit(390,844)
    click(c,'棋馆')
    key=a.evaluate('state.watch')
    if remote:
        assert key and key not in c.request.get(url+'/api/hall').text()
        # Only open our own private game on a shared staging service.
        c.goto(url+'/?watch='+key)
    else:
        c.locator('.hall-row').filter(has_text='观战').click()
    expect(c.locator('.mode')).to_contain_text('观战')
    assert '?watch=' in c.url and a.url.split('=')[-1] not in c.url
    expect(button(c,'认输')).to_have_count(0)
    expect(button(c,'和棋')).to_have_count(0)
    expect(a.locator('.limit')).to_contain_text('1 人观战')
    assert not set(c.evaluate("Object.keys(state)")) & {'rev','offer','token','watch','seats','shared'}
    player=a.evaluate("({gameId:state.game.id,rev:state.rev})")
    c.evaluate('''m=>{
        for(const cmd of [{resign:true},{move:{from:70,to:67}},{offer:'draw'}])
            connection.send(JSON.stringify({...m,...cmd}))
    }''',player)
    click(a,'分享')
    button(a,'复制观战链接').wait_for()
    click(a,'关闭')
    at=time.monotonic()
    play(a,b,70,67)
    click(b,'致意')
    click(b,'好棋')
    expect(a.locator('.limit')).to_contain_text('好棋')
    play(b,a,7,24)
    expect(c.locator('.steps button')).to_have_count(0)
    c.reload()
    expect(c.locator('.mode')).to_contain_text('观战')
    if time.monotonic()-at<14:
        expect(c.locator('.steps button')).to_have_count(0)
    expect(c.locator('.steps button')).to_have_count(2,timeout=21000)
    assert time.monotonic()-at>=15
    click(c,'上一步')
    snap(c,'watch')
    click(c,'返回直播')
    click(a,'认输')
    click(a,'确认认输')
    joint=a.locator('.together')
    expect(joint).to_contain_text('炮二平五')
    snap(a,'result')
    joint.click()
    expect(b.locator('.together')).to_contain_text('棋友在席')
    b.locator('.together').click()
    expect(b.locator('.study h3')).to_contain_text('共研')
    expect(a.locator('.study .count')).to_contain_text('同步')
    play(a,b,82,65)
    play(b,a,7,24)
    snap(b,'joint')
    click(a,'退一步')
    expect(b.locator('.branch button')).to_have_count(2)
    click(b,'后一手')
    expect(a.locator('.shared-position')).to_contain_text('1 手后')
    click(b,'退出共研')
    click(b,'换先再来一局')
    click(a,'接受重赛')
    play(b,a,82,65)
    expect(c.locator('dialog')).to_contain_text('认输',timeout=20000)
    expect(button(c,'换先再来一局')).to_have_count(0)
    click(a,'认输')
    click(a,'确认认输')
    expect(b.locator('dialog')).to_contain_text('认输')
    for p in [a,b,c]: p.close()
    print('Gallery passed', flush=True)


def replace_invitation():
    host=visit()
    for label in ['新对局','好友对弈','创建棋室']:
        click(host,label)
    button(host,'复制邀请链接').wait_for()
    old=host.url
    payload={'side':1,'minutes':5,'increment':0,'visibility':0}
    def invite(data):
        return host.request.post(url+'/api/rooms',headers={'Origin':url},data=data)
    assert invite(dict(payload,side=2)).status==400
    assert invite(dict(payload,extra='x'*1024)).status==400
    replacement=invite(payload)
    assert replacement.status==201
    expect(host.locator('dialog')).to_contain_text('失效')
    visitor=visit(dest=old)
    expect(visitor.locator('dialog')).to_contain_text('失效')
    rows=host.request.get(url+'/api/hall').json()['recent']
    assert [r['id'] for r in rows]==[replacement.json()['id']]
    host.close()
    visitor.close()
    print('Invitation replacement passed',flush=True)


def hall_refresh():
    p=visit()
    p.clock.install()
    p.evaluate("""()=>{
        window.away=false
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>away})
        window.show=visible=>{away=!visible;document.dispatchEvent(new Event('visibilitychange'))}
    }""")
    calls=[]
    p.on('request',lambda r: calls.append(r) if r.url.endswith('/api/hall') else None)
    def after(n, action):
        calls.clear()
        action()
        p.wait_for_timeout(300)
        assert len(calls)==n,(len(calls),n)
    after(1,lambda: click(p,'棋馆'))
    after(1,lambda: p.clock.run_for(12500))
    after(0,lambda: p.evaluate('show(false)'))
    after(0,lambda: p.clock.run_for(60000))
    after(1,lambda: p.evaluate('show(true)'))
    # A failed refresh, such as one before the network is back, clears after the next success.
    p.route('**/api/hall',lambda route: route.abort())
    after(1,lambda: p.clock.run_for(12500))
    expect(p.get_by_role('alert')).to_contain_text('无法连接棋馆')
    p.unroute('**/api/hall')
    after(1,lambda: p.clock.run_for(12500))
    expect(p.get_by_role('alert')).to_have_count(0)
    p.close()
    print('Hall refresh passed',flush=True)


def concurrent_admission():
    # One identity races for two invitations managed by different room objects.
    a,b,guest=visit(),visit(390,844),visit()
    for host in [a,b]:
        for label in ['新对局','好友对弈','创建棋室']:
            click(host,label)
        button(host,'复制邀请链接').wait_for()
    ids=[p.url.split('=')[-1] for p in [a,b]]
    frames=guest.evaluate("""async ids=>{
        window.races=[]
        return Promise.all(ids.map(id=>new Promise((resolve,reject)=>{
            const ws=new WebSocket('/live?room='+id)
            races.push(ws)
            const timer=setTimeout(()=>reject(new Error('seat timeout')),12000)
            ws.onopen=()=>ws.send(JSON.stringify({id}))
            ws.onmessage=e=>{
                const m=JSON.parse(e.data)
                if(m.error||m.joined){clearTimeout(timer);resolve(m)}
            }
        })))
    }""",ids)
    assert sum(bool(m.get('joined')) for m in frames)==1
    assert sum(bool(m.get('error')) for m in frames)==1
    i=next(i for i,m in enumerate(frames) if m.get('joined'))
    assert guest.request.get(url+'/api/seat').json()['active']==ids[i]
    winner=[a,b][i]
    click(winner,'认输')
    click(winner,'确认认输')
    expect(winner.locator('dialog')).to_contain_text('认输')
    assert not guest.request.get(url+'/api/seat').json()['active']
    for p in [a,b,guest]: p.close()
    print('Concurrent admission passed',flush=True)


def queue_race():
    a,b=visit(),visit()
    # Use a pending pair to force crossed cancel and stale ready frames.
    for page in [a,b]:
        page.evaluate("""()=>{
          window.enterQueue=()=>{
            const ws=new WebSocket('/live?queue=1')
            ws.events=[]
            ws.onopen=()=>ws.send(JSON.stringify({queue:{minutes:30,increment:0}}))
            ws.onmessage=e=>ws.events.push(JSON.parse(e.data))
            return ws
          }
          window.first=enterQueue()
        }""")
        page.wait_for_function('first.events.some(m=>m.waiting)')
        if page==a:
            page.evaluate('window.duplicate=enterQueue()')
            page.wait_for_function('duplicate.events.some(m=>m.error)')
    for page in [a,b]:
        page.wait_for_function('first.events.some(m=>m.check)')
    for page in [a,b]:
        page.evaluate("""()=>{
          first.send(JSON.stringify({cancel:true}))
          first.send(JSON.stringify({ready:first.events.find(m=>m.check).check}))
        }""")
    for page in [a,b]:
        page.wait_for_function('first.events.some(m=>m.cancelled)')
        assert not page.evaluate('first.events.some(m=>m.found)')
        assert not page.request.get(url+'/api/seat').json()['active']
        page.close()
    print('Queue race passed',flush=True)


def timeout_after_restart():
    global server
    a=visit(844,390)
    for label in ['棋馆','邀请好友','凭链接','黑后','创建棋室']: click(a,label)
    button(a,'复制邀请链接').wait_for()
    b=visit(320,568,a.url)
    click(b,'设置')
    click(b,'月夜山居 · 深色主题')
    click(b,'关闭')
    button(b,'认输').wait_for()
    expect(button(b,'认输')).to_be_enabled()
    assert b.evaluate("state.side") == 1
    key=b.evaluate('state.watch')
    assert key and key not in b.request.get(url+'/api/hall').text()
    snap(b,'small')
    snap(a,'landscape')
    c=visit()
    for label in ['新对局','好友对弈','创建棋室']:
        click(c,label)
    button(c,'复制邀请链接').wait_for()
    waiting=c.url.split('=')[-1]
    # Age the isolated fixture instead of sleeping through a 15-minute clock.
    stop(server)
    code=a.url.split('=')[-1]
    if cloudflare:
        changed = set()
        expires = int(time.time()*1000)+12000
        for path in Path(folder).rglob('*.sqlite'):
            with sqlite3.connect(path) as db:
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='desks'").fetchone():
                    db.execute("UPDATE desks SET expires=? WHERE id=?", (expires,waiting))
                if not db.execute("SELECT 1 FROM sqlite_master WHERE name='snapshots'").fetchone():
                    continue
                row = db.execute("SELECT body FROM snapshots WHERE kind='current' AND part=0").fetchone()
                if not row:
                    continue
                body = json.loads(row[0])
                if body['id'] == code:
                    body['game']['since'] = expires-900000
                elif body['id'] == waiting:
                    body['updated'] = expires-3600000
                else:
                    continue
                db.execute("UPDATE snapshots SET body=? WHERE kind='current' AND part=0",
                           (json.dumps(body),))
                changed.add(body['id'])
        assert changed=={code,waiting}
    else:
        with sqlite3.connect(folder+'/test.sqlite') as db:
            row=db.execute('SELECT body FROM rooms WHERE id=?',(code,)).fetchone()
            body=json.loads(row[0])
            body['game']['since']-=901000
            db.execute('UPDATE rooms SET body=? WHERE id=?',(json.dumps(body),code))
            body=json.loads(db.execute('SELECT body FROM rooms WHERE id=?',(waiting,)).fetchone()[0])
            body['updated']-=3601000
            db.execute('UPDATE rooms SET body=? WHERE id=?',(json.dumps(body),waiting))
    server=start()
    for p in [a,b]:
        expect(p.locator('dialog')).to_contain_text('超时',timeout=24000)
        assert p.evaluate('state.game.result.winner')==-1
        p.close()
    expect(c.locator('dialog')).to_contain_text('失效',timeout=16000)
    assert not c.request.get(url+'/api/hall').json()['recent']
    c.close()
    print('Timeout and expiry passed',flush=True)

with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    errors=[]
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
    server=None if remote else start()
    try:
        # Do not join a real person's queue, stop a remote server, or edit remote data.
        for check in ([gallery] if remote else [gallery,matching,replace_invitation,hall_refresh,concurrent_admission,queue_race,recovery,timeout_after_restart]):
            if remote or not os.getenv('YIJING_CHECK') or check.__name__ in os.environ['YIJING_CHECK'].split(','):
                check()
        assert not errors, errors
    finally:
        if server: stop(server)
        browser.close()
