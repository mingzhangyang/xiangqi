"""Optional end-to-end checks. Run after npm run offline and npm start.
Requires Python Playwright with Chromium. See docs/product.md.
"""
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('YIJING_URL', 'http://localhost:3000')
SHOTS = os.environ.get('YIJING_SHOTS')


def button(page, name):
    return page.get_by_role('button', name=name, exact=True)


def cell(page, index):
    return page.locator(f'[data-index="{index}"]')


def snap(page, name):
    if SHOTS:
        page.wait_for_timeout(360)
        page.screenshot(path=Path(SHOTS) / f'{name}.png')


def study(page, width):
    button(page, '专注模式').click()
    snap(page, f'focus{width}')
    button(page, '退出专注').click()
    original = page.evaluate('localStorage.yj_active')
    button(page, '试走').click()
    cell(page, 70).click()
    expect(cell(page, 7)).to_have_attribute('aria-label', '黑方马 8列1行，可落子，落子后可被吃')
    cell(page, 7).click()
    expect(page.locator('.insight')).to_contain_text('黑方车可吃炮')
    snap(page, f'study{width}')
    page.locator('.insight button').click()
    expect(cell(page, 7)).to_have_attribute('aria-label', '黑方车 8列1行')
    button(page, '退一步').click()
    button(page, '局面详情与 FEN').click()
    assert page.locator('input').input_value().endswith(' b')
    page.keyboard.press('Escape')
    button(page, '回起点').click()
    cell(page, 70).click()
    cell(page, 67).click()
    button(page, '回起点').click()
    button(page, '续走 炮二进七').click()
    button(page, '续走 车9平8').click()
    button(page, '提示').click()
    page.locator('.insight button').click()
    button(page, '退出试走').click()
    assert page.evaluate('localStorage.yj_active') == original


def play_local(page, width):
    button(page, '新对局').click()
    button(page, '同屏对弈').click()
    button(page, '开始对弈').click()
    if width < 1000:
        cell(page, 70).tap()
        cell(page, 67).tap()
    else:
        cell(page, 70).drag_to(cell(page, 67))
    expect(cell(page, 67)).to_have_attribute('aria-label', '红方炮 5列8行')
    cell(page, 7).focus()
    for key in ['Enter', 'ArrowLeft', 'ArrowDown', 'ArrowDown', 'Enter']:
        page.keyboard.press(key)
    expect(cell(page, 24)).to_have_attribute('aria-label', '黑方马 7列3行')
    button(page, '翻转').click()
    button(page, '悔棋').click()
    expect(cell(page, 7)).to_have_attribute('aria-label', '黑方马 8列1行')
    if width == 1440:
        page.locator('.theme').click()
        page.reload()
        page.wait_for_selector('.night')
        snap(page, 'night')
    button(page, '和棋').click()
    button(page, '双方同意').click()
    button(page, '再来一局').click()
    expect(page.locator('.steps')).to_have_count(0)


def computer(visit):
    page = visit(390, 844)
    cell(page, 70).tap()
    cell(page, 67).tap()
    page.wait_for_selector('.steps button:nth-child(3)')
    button(page, '提示').tap()
    button(page, '预演下一步').wait_for()
    snap(page, 'forecast')
    button(page, '预演下一步').tap()
    button(page, '试走').tap()
    expect(page.locator('.branch button')).to_have_count(2)
    button(page, '退出试走').tap()
    button(page, '上一步').tap()
    button(page, '试走').tap()
    expect(page.locator('.study h3')).to_contain_text('黑方走')
    button(page, '退出试走').tap()
    button(page, '返回对局').tap()
    button(page, '棋谱库').tap()
    page.locator('dialog .list > div button').first.click()
    button(page, '下一步').click()
    button(page, '试走').click()
    expect(page.locator('.study h3')).to_contain_text('黑方走')
    button(page, '退出试走').click()
    button(page, '退出复盘').click()
    assert page.evaluate('JSON.parse(localStorage.yj_active).steps.length') == 3
    page.close()


def friends(visit):
    a = visit(1440, 900)
    button(a, '新对局').click()
    button(a, '好友对弈').click()
    button(a, '创建棋室').click()
    button(a, '复制邀请链接').wait_for()
    button(a, '关闭').click()
    b = visit(390, 844, a.url)
    for page in [a, b]:
        expect(button(page, '修习')).to_be_disabled()
        expect(button(page, '试走')).to_have_count(0)
        expect(button(page, '提示')).to_have_count(0)
    cell(a, 70).click()
    cell(a, 67).click()
    b.wait_for_selector('[data-index="67"].landed')
    b.reload()
    b.wait_for_selector('[data-index="67"].landed')
    cell(b, 7).tap()
    cell(b, 24).tap()
    a.wait_for_selector('[data-index="24"].landed')
    # Each seat may send one offer every 500 ms.
    for answer in ['拒绝', '同意和棋']:
        a.wait_for_timeout(600)
        button(a, '和棋').click()
        button(a, '发送提议').click()
        button(b, answer).click()
    a.wait_for_timeout(600)
    button(a, '换先再来一局').click()
    button(b, '接受重赛').click()
    b.wait_for_selector('dialog', state='detached')
    cell(b, 82).tap()
    cell(b, 65).tap()
    a.wait_for_selector('[data-index="65"].landed')
    assert a.url == b.url
    assert a.evaluate("JSON.parse(localStorage.yj_games).some(g=>g.result?.reason==='双方议和')")
    button(a, '认输').click()
    button(a, '确认认输').click()
    button(b, '换先再来一局').wait_for()
    a.close()
    b.close()


def offline(visit):
    page = visit(390, 844, BASE + '/Yijing.html')
    page.context.set_offline(True)
    button(page, '新对局').click()
    expect(button(page, '好友对弈')).to_have_count(0)
    button(page, '关闭').click()
    button(page, '提示').click()
    button(page, '预演下一步').click()
    button(page, '试走').click()
    expect(page.locator('.branch button')).to_have_count(2)
    button(page, '退出试走').click()
    button(page, '修习').click()
    button(page, '残局挑战').click()
    page.get_by_text('双车错').click()
    button(page, '提示').click()
    button(page, '返回原局面').wait_for()
    page.locator('.suggest').tap()
    page.locator('.target').first.wait_for()
    page.close()



def setup_position(page, width):
    button(page, '新对局').click()
    button(page, '自定义摆棋 · 导入 FEN').click()
    expect(button(page, '开始续弈')).to_be_enabled()
    snap(page, f'edit{width}')
    button(page, '清空').click()
    expect(button(page, '开始续弈')).to_be_disabled()
    button(page, '放置红方帅').click()
    cell(page, 85).click()
    button(page, '放置黑方将').click()
    cell(page, 4).click()
    expect(page.locator('.invalid')).to_contain_text('照面')
    button(page, '撤销').click()
    expect(page.locator('.invalid')).to_contain_text('请放置黑方将')
    button(page, '初始').click()
    button(page, '移动').click()
    cell(page, 70).drag_to(cell(page, 7))
    expect(cell(page, 7)).to_have_attribute('aria-label', '红方炮 8列1行')
    button(page, '撤销').click()
    if button(page, 'FEN').is_visible():
        button(page, 'FEN').click()
    fen = page.get_by_label('象棋 FEN', exact=True)
    fen.fill('9/9 b')
    button(page, '载入 FEN').click()
    expect(page.locator('.editor-fen')).to_contain_text('有误')
    expect(button(page, '开始续弈')).to_be_disabled()
    initial = fen.get_attribute('placeholder')
    fen.fill(initial[:-1] + 'b')
    button(page, '载入 FEN').click()
    expect(button(page, '黑方先行')).to_have_attribute('aria-pressed', 'true')
    button(page, '同屏').click()
    button(page, '开始续弈').click()
    expect(page.locator('.empty')).to_contain_text('黑方先行')
    cell(page, 7).click()
    cell(page, 24).click()
    expect(page.locator('.steps')).to_contain_text('马8进7')
    button(page, '和棋').click()
    button(page, '双方同意').click()
    button(page, '再来一局').click()
    expect(page.locator('.empty')).to_contain_text('黑方先行')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')


def review_game(page, width):
    button(page, '新对局').click()
    button(page, '同屏对弈').click()
    button(page, '开始对弈').click()
    for start, end in [(70, 7), (8, 7), (82, 65), (1, 20), (60, 51), (0, 1)]:
        cell(page, start).click()
        cell(page, end).click()
        expect(cell(page, end)).to_have_class(re.compile(r'\blanded\b'))
    button(page, '认输').click()
    button(page, '确认认输').click()
    pause = button(page, '暂停分析')
    if pause.is_visible():
        # Pause immediately, before the last position finishes.
        pause.evaluate("button => button.click()")
        resume = button(page, '继续分析')
        if resume.is_visible():
            resume.click()
    page.locator('dialog').get_by_text('智能复盘', exact=True).click()
    expect(page.locator('.report-status')).to_contain_text('6 手已分析', timeout=30000)
    page.get_by_role('slider').press('Home')
    expect(page.locator('.review-lines button')).to_have_count(3)
    expect(page.locator('.review-lines')).to_contain_text('炮二进七')
    expect(page.locator('.reason')).to_contain_text('吃回炮')
    expect(page.locator('.eval-graph i[aria-current=true]')).to_have_count(1)
    page.locator('.review-scrub strong').click()
    snap(page, f'report{width}')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    if width in [1440, 390, 844, 768]:
        expect(button(page, '从这里试走')).to_be_in_viewport(ratio=1)
    button(page, '复盘依据').click()
    expect(page.locator('dialog')).to_contain_text('经典评估')
    if page.locator('dialog .terms').count():
        expect(page.locator('dialog .terms strong')).to_have_count(2)
        snap(page, f'evidence{width}')
    button(page, '关闭').click()
    page.locator('.review-lines button').nth(1).click()
    page.locator('.review-sequence button').last.click()
    button(page, '从这里试走').click()
    expect(page.locator('.branch button')).to_have_count(3)
    button(page, '退出试走').click()
    expect(page.locator('.review-lines button').nth(1)).to_have_attribute('aria-pressed', 'true')
    button(page, '返回').click()
    expect(page.locator('.steps button')).to_have_count(6)


def book_roundtrip(page, width):
    original = page.evaluate('localStorage.yj_active')
    button(page, '试走').click()
    cell(page, 70).click()
    cell(page, 7).click()
    page.locator('.insight button').click()
    button(page, '回起点').click()
    cell(page, 70).click()
    cell(page, 67).click()
    button(page, '保存研究').click()
    page.get_by_label('研究名称', exact=True).fill('中炮与换马')
    button(page, '保存并收藏').click()
    button(page, '退出试走').click()
    assert page.evaluate('localStorage.yj_active') == original
    page.reload()
    button(page, '棋谱库').click()
    button(page, '研究').click()
    query = page.get_by_label('搜索棋谱', exact=True)
    query.fill('无匹配')
    expect(page.locator('.books>div')).to_have_count(0)
    query.fill('中炮')
    expect(page.locator('.books>div')).to_have_count(1)
    snap(page, f'books{width}')
    with page.expect_download() as saved:
        button(page, '导出 JSON 棋谱').click()
    data = saved.value.path().read_bytes()
    button(page, '取消收藏').click()
    button(page, '收藏棋谱').click()
    button(page, '删除棋谱').click()
    button(page, '确认删除').click()
    expect(page.locator('.books>div')).to_have_count(0)
    upload = page.locator('dialog input[type=file]')
    upload.set_input_files(dict(name='bad.json', mimeType='application/json', buffer=b'{}'))
    expect(page.locator('dialog')).to_contain_text('无法导入')
    upload.set_input_files(dict(name='study.json', mimeType='application/json', buffer=data))
    expect(page.locator('dialog')).to_contain_text('已导入并收藏')
    page.locator('.books button').filter(has_text='中炮与换马').click()
    expect(cell(page, 67)).to_have_attribute('aria-label', '红方炮 5列8行')
    button(page, '回起点').click()
    expect(button(page, '续走 炮二平五')).to_be_visible()
    button(page, '续走 炮二进七').click()
    button(page, '续走 车9平8').click()
    expect(cell(page, 7)).to_have_attribute('aria-label', '黑方车 8列1行')
    assert page.evaluate('localStorage.yj_active') == original


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        errors = []

        def visit(w, h, url=BASE):
            page = browser.new_page(viewport=dict(width=w, height=h), has_touch=w < 1000)
            page.set_default_timeout(8000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(url)
            page.wait_for_selector('.board')
            return page

        for w, h in [(1440, 900), (390, 844), (844, 390), (360, 740),
                     (768, 1024), (1024, 768), (320, 568), (568, 320)]:
            print(w, h, flush=True)
            page = visit(w, h)
            snap(page, f'final{w}')
            study(page, w)
            play_local(page, w)
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.close()
        for width, height in [(1440, 900), (390, 844), (844, 390), (320, 568), (768, 1024)]:
            print('Research', width, height, flush=True)
            for check in [setup_position, review_game, book_roundtrip]:
                page = visit(width, height)
                check(page, width)
                page.close()
        # Deliver only the HTML body, even the first navigation runs offline.
        artifact = browser.new_context()
        html = artifact.request.get(BASE + '/Yijing.html').body()
        artifact.close()
        for check in [review_game, book_roundtrip]:
            page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.context.set_offline(True)

            def single_file(route):
                if route.request.url == BASE + '/Yijing.html':
                    route.fulfill(body=html, content_type='text/html; charset=utf-8')
                else:
                    errors.append('Unexpected request ' + route.request.url[:120])
                    route.abort()

            page.route('**/*', single_file)
            page.goto(BASE + '/Yijing.html')
            check(page, 390)
            page.close()
        computer(visit)
        friends(visit)
        offline(visit)
        assert not errors, errors
        print('All browser checks passed')
