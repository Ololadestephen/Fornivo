import unittest
from importlib.util import find_spec

from fornivo.pilot_build import ENGINE_ONLY, manifest
from fornivo.scope import Blocked


class PilotBuildTests(unittest.TestCase):
    def test_no_controller(self):
        with self.assertRaises(Blocked):
            manifest("controller")

    @unittest.skipUnless(
        find_spec("waitress"), "Install requirements.txt for the pilot build"
    )
    def test_role_separation(self):
        web = manifest("web")
        worker = manifest("missing")
        self.assertEqual(worker, manifest("replay"))
        self.assertTrue(set(ENGINE_ONLY) <= worker.keys())
        self.assertFalse(set(ENGINE_ONLY) & web.keys())
        self.assertIn("fornivo/web/pilot.html", web)
        self.assertNotIn("fornivo/worker_api.py", web)
        self.assertNotIn("fornivo/public.py", worker)
        for module in ("box_cloud", "box_bridge", "box_session"):
            self.assertIn(f"fornivo/{module}.py", web)
            self.assertNotIn(f"fornivo/{module}.py", worker)
        for key in worker.keys() | web.keys():
            self.assertTrue(
                key.startswith(("fornivo/", "waitress/", "gate0/", "defusedxml/"))
            )
            self.assertNotIn(
                key,
                {
                    "fornivo/sprites.py",
                    "fornivo/live_box.py",
                    "fornivo/workspace.py",
                    "fornivo/web/live.js",
                },
            )
