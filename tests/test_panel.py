"""Offline, real-browser regression test. Requires Python Playwright and Edge."""
import json
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

SCRIPT = Path(__file__).resolve().parents[1] / "radiko-player-enhancer.user.js"
POSITION = "radiko_skip_panel_position_v1"
OPTIONS = "radiko_skip_options_v1"

HTML = """<!doctype html><meta charset="UTF-8">
<style>body{margin:0;height:2400px}#stream-player{margin:180px 24px 0}</style>
<div id="stream-player"><a class="play-radio btn--play">play</a></div>
<script>
window.unsafeWindow = window;
window.seekCalls = 0; window.playCalls = 0;
let left = 400;
const knob = {length:1, is:()=>false, position:()=>({left}),
  css:(_,value)=>{left=value;}};
window.$ = () => ({length:1,find:()=>knob,width:()=>900});
$.Radiko={Player:{View:{seekBarView:{onDragSeekKnob:()=>seekCalls++}}}};
window.player={totm:()=>900000,fttm:()=>0};
document.querySelector('.play-radio').onclick=()=>playCalls++;
if (!localStorage.getItem('radiko_skip_options_v1')) {
  localStorage.setItem('radiko_skip_options_v1',JSON.stringify({
    autoPlay:false,rememberVolume:false,keyboardEnabled:true
  }));
}
</script>"""


class PanelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel="msedge", headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1440, "height": 900})
        self.page = self.context.new_page()
        self.page.route("**/*", lambda route: route.fulfill(
            status=200, content_type="text/html; charset=utf-8", body=HTML
        ) if route.request.is_navigation_request() else route.abort())
        self.open()
        self.panel = self.page.locator(".my-skip-buttons")
        self.handle = self.page.locator(".my-skip-drag-handle")
        self.reset = self.page.locator(".my-skip-position-reset")

    def tearDown(self):
        self.context.close()

    def open(self):
        self.page.goto("https://radiko.test/")
        self.page.add_script_tag(path=SCRIPT)
        self.page.locator(".my-skip-drag-handle").wait_for()

    def saved(self):
        return self.page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", POSITION)

    def drag(self, dx, dy, release=True):
        box = self.handle.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        self.page.mouse.move(x, y)
        self.page.mouse.down()
        self.page.mouse.move(x + dx, y + dy, steps=8)
        if release:
            self.page.mouse.up()

    def assert_in_viewport(self):
        box = self.panel.bounding_box()
        width, height = self.page.viewport_size.values()
        self.assertGreaterEqual(box["x"], 0)
        self.assertGreaterEqual(box["y"], 0)
        self.assertLessEqual(box["x"] + box["width"], width + 1)
        self.assertLessEqual(box["y"] + box["height"], height + 1)

    def assert_docked(self):
        self.assertEqual(self.page.locator("#stream-player > .my-skip-buttons").count(), 1)
        self.assertFalse(self.reset.is_visible())
        self.assertIsNone(self.saved())

    def test_initial_dock_and_click_no_move(self):
        self.assert_docked()
        self.handle.click()
        self.assert_docked()
        self.assertEqual(self.page.locator(".my-skip-button").count(), 10)
        self.page.locator(".my-skip-button").first.click()
        self.assertEqual(self.page.evaluate("seekCalls"), 1)

    def test_drag_scroll_reload_reset(self):
        self.drag(120, 170)
        self.assertTrue(self.reset.is_visible())
        self.assertEqual(self.page.locator("body > .my-skip-floating").count(), 1)
        saved = self.saved()
        self.assertIsNotNone(saved)
        self.assert_in_viewport()
        box = self.panel.bounding_box()
        self.page.evaluate("window.scrollTo(0, 500)")
        self.assertEqual(self.panel.bounding_box(), box)
        self.open()
        self.assertEqual(self.saved(), saved)
        self.assertEqual(self.panel.bounding_box(), box)
        self.reset.click()
        self.assert_docked()
        self.open()
        self.assert_docked()

    def test_boundaries_resize_and_restore(self):
        self.drag(500, 650)
        self.assert_in_viewport()
        saved = self.saved()
        self.page.set_viewport_size({"width": 580, "height": 360})
        self.page.wait_for_timeout(100)
        self.assert_in_viewport()
        self.assertEqual(self.saved(), saved)
        self.page.set_viewport_size({"width": 1440, "height": 900})
        self.page.wait_for_timeout(100)
        self.assert_in_viewport()

    def test_pointer_cancel_and_no_seek(self):
        self.drag(100, 60, release=False)
        self.assertTrue(self.reset.is_visible())
        self.assertIsNone(self.saved())
        self.page.evaluate("""() => {
          document.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,bubbles:true}));
        }""")
        self.page.mouse.up()
        self.assert_docked()
        self.assertEqual(self.page.evaluate("seekCalls"), 0)
        self.assertEqual(self.page.evaluate("playCalls"), 0)

    def test_settings_refresh_and_existing_controls(self):
        self.drag(50, 90)
        saved = self.saved()
        self.page.locator(".my-skip-setting-button").click()
        self.page.locator(".my-skip-save-button").click()
        self.assertEqual(self.saved(), saved)
        self.assertTrue(self.reset.is_visible())
        self.page.locator(".my-skip-button").last.click()
        self.assertEqual(self.page.evaluate("seekCalls"), 1)
        self.page.locator("body").click(position={"x": 10, "y": 10})
        self.page.keyboard.press("ArrowRight")
        self.assertEqual(self.page.evaluate("seekCalls"), 2)
        self.page.keyboard.press("Space")
        self.assertEqual(self.page.evaluate("playCalls"), 1)

    def test_keyboard_move_not_seek(self):
        self.handle.focus()
        self.page.keyboard.press("ArrowRight")
        self.assertTrue(self.reset.is_visible())
        self.assertIsNotNone(self.saved())
        self.assertEqual(self.page.evaluate("seekCalls"), 0)
        self.reset.focus()
        self.page.keyboard.press("Space")
        self.assert_docked()
        self.assertEqual(self.page.evaluate("playCalls"), 0)

    def test_player_replacement_and_invalid_position(self):
        self.page.evaluate("""() => {
          document.querySelector('#stream-player').outerHTML='<div id="stream-player"></div>';
        }""")
        self.page.locator("#stream-player > .my-skip-buttons").wait_for()
        self.assert_docked()
        self.page.evaluate("(key) => localStorage.setItem(key, 'not json')", POSITION)
        self.open()
        self.assertEqual(self.page.locator("#stream-player > .my-skip-buttons").count(), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
