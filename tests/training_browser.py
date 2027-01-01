"""Functional checks for the practice table. Run after npm run offline and npm start."""
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from browser import BASE, button, cell, snap


def journal(page):
    return page.evaluate('JSON.parse(localStorage.getItem("yj_training_v1"))')


def study(page, w):
    original = page.evaluate('localStorage.yj_active')
    button(page, '修习').click()
    expect(page.locator('.practice-title')).to_contain_text('每日一题')
    snap(page, f'daily{w}')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if w in [390, 844, 1440, 768]:
        expect(button(page, '成长记录')).to_be_in_viewport(ratio=1)
    button(page, '学堂').click()
    snap(page, f'school{w}')
    page.locator('.practice-list button').first.click()
    cell(page, 67).click()
    cell(page, 48).click()
    expect(page.locator('.practice-body p')).to_contain_text('马腿')
    cell(page, 60).click()
    expect(page.locator('.practice-status')).to_contain_text('独立完成')
    button(page, '下一题').click()
    expect(page.locator('.practice-title')).to_contain_text('炮架')
    button(page, '提示选子').click()
    button(page, '查看走法').click()
    page.locator('.suggest').wait_for()
    cell(page, 72).click()
    cell(page, 36).click()
    expect(page.locator('.practice-status')).to_contain_text('练习完成')
    button(page, '成长记录').click()
    expect(page.locator('.terms')).to_contain_text('1 / 2')
    snap(page, f'growth{w}')
    button(page, '关闭').click()
    button(page, '退出修习').click()
    assert page.evaluate('localStorage.yj_active') == original
    assert len(journal(page)['entries']) == 2
    page.reload()
    button(page, '修习').click()
    button(page, '成长记录').click()
    expect(page.locator('.terms')).to_contain_text('1 / 2')
    button(page, '关闭').click()


def collection(page, w):
    button(page, '修习').click()
    button(page, '题库').click()
    button(page, '一步').click()
    page.locator('.practice-list button').first.click()
    cell(page, 17).click()
    cell(page, 13).click()
    button(page, '看应手').click()
    expect(cell(page, 13)).to_have_attribute('aria-label', '黑方将 5列2行')
    button(page, '收回应手').click()
    button(page, '再试一次').click()
    cell(page, 17).drag_to(cell(page, 14))
    expect(page.locator('.practice-body p')).to_contain_text('困毙')
    assert journal(page)['entries'][0]['misses'] == 1
    button(page, '题库').click()
    button(page, '两步').click()
    page.locator('.practice-list button').filter(has_text='残局 03').first.click()
    for n, target in enumerate([13, 30]):
        button(page, '提示选子').click()
        button(page, '查看走法').click()
        page.locator('.suggest').wait_for()
        page.locator('.suggest').click()
        page.locator('.target').first.wait_for()
        cell(page, target).click()
        if n == 0:
            button(page, '提示选子').wait_for()
            expect(page.locator('.practice-status')).to_contain_text('余 1 步')
    button(page, '下一题').wait_for()
    button(page, '学堂').click()
    button(page, '开局猜着').click()
    page.locator('.practice-list button').filter(has_text='屏风马').click()
    cell(page, 1).click()
    cell(page, 20).click()
    expect(page.locator('.practice-body p')).to_contain_text('双马')
    button(page, '学堂').click()
    button(page, '实战赏析').click()
    page.locator('.practice-list button').first.click()
    snap(page, f'guess{w}')
    cell(page, 61).click()
    cell(page, 79).click()
    button(page, '回看五手').click()
    for i in range(5):
        button(page, '下一手').click()
    expect(button(page, '下一手')).to_be_disabled()
    expect(page.locator('.practice-body p')).to_contain_text('炮8进2')
    snap(page, f'finish{w}')
    button(page, '上一手').click()
    button(page, '收起').click()
    button(page, '退出修习').click()


def automatic(page, w):
    time = datetime.now(timezone.utc)
    page.clock.set_fixed_time(time)
    button(page, '新对局').click()
    button(page, '自定义摆棋 · 导入 FEN').click()
    if button(page, 'FEN').is_visible():
        button(page, 'FEN').click()
    page.get_by_label('象棋 FEN', exact=True).fill('4k4/8R/9/9/9/9/9/9/9/3K5 w')
    button(page, '载入 FEN').click()
    button(page, '开始续弈').click()
    cell(page, 17).click()
    cell(page, 13).click()
    expect(page.locator('.steps button')).to_have_count(2)
    button(page, '认输').click()
    button(page, '确认认输').click()
    expect(page.locator('dialog')).to_contain_text('已收录到')
    button(page, '关闭').click()
    original = page.evaluate('localStorage.yj_active')
    assert len(journal(page)['cards']) == 1
    page.clock.set_fixed_time(time + timedelta(days=1))
    button(page, '修习').click()
    expect(page.locator('.practice-title')).to_contain_text('再走这一手')
    expect(page.locator('.practice-body')).not_to_contain_text('车一平四')
    snap(page, f'retry{w}')
    cell(page, 17).click()
    cell(page, 15).click()
    expect(page.locator('.practice-body p')).to_contain_text('另一种可行选择')
    expect(page.locator('.practice-status')).to_contain_text('独立完成')
    button(page, '退出修习').click()
    page.clock.set_fixed_time(time + timedelta(days=4))
    button(page, '修习').click()
    cell(page, 17).click()
    cell(page, 14).click()
    expect(page.locator('.practice-body p')).to_contain_text('与复盘首选一致')
    button(page, '成长记录').click()
    expect(page.locator('.terms')).to_contain_text('1 / 1')
    assert page.evaluate('localStorage.yj_active') == original


def imported(page, w):
    button(page, '棋谱库').click()
    page.locator('input[type=file]').set_input_files(Path('examples/one-rook.json'))
    page.locator('.books button').first.click()
    button(page, '智能复盘').click()
    button(page, '收录并再练这手').wait_for()
    assert not (journal(page) or {}).get('cards')
    button(page, '收录并再练这手').click()
    expect(page.locator('.practice-title')).to_contain_text('棋谱库')
    cell(page, 17).click()
    cell(page, 13).click()
    button(page, '看应手').click()
    button(page, '再试一次').click()
    cell(page, 17).click()
    cell(page, 14).click()
    expect(page.locator('.practice-status')).to_contain_text('练习完成')
    assert len(journal(page)['cards']) == 1
    button(page, '实战再练').click()
    button(page, '移出练习').click()
    button(page, '确认移除').click()
    assert not journal(page)['cards']
    button(page, '退出修习').click()
    expect(page.locator('.review-desk')).to_be_visible()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
        errors = []
        for w, h in [(390, 844),(1440, 900),(844, 390),(768, 1024),(320, 568)]:
            for check in ([study, collection, automatic, imported] if w in [390, 1440] else [study]):
                print(w, check.__name__, flush=True)
                page = browser.new_page(viewport=dict(width=w, height=h),has_touch=w<1000)
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(6500)
                page.goto(BASE)
                check(page, w)
                page.close()
        page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(6500)
        page.goto(BASE + '/Yijing.html')
        page.context.set_offline(True)
        collection(page, 390)
        imported(page, 390)
        assert not errors, errors
        print('Practice checks passed')
