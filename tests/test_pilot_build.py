import unittest
from importlib.util import find_spec

from fornivo.box_launch import CONTROLLER_ID, command
from fornivo.pilot_build import ENGINE_ONLY, manifest
from fornivo.scope import Blocked


class PilotBuildTests(unittest.TestCase):
    def test_launcher_drops_privileges_and_environment(self):
        for user, role in (("nobody", "public"), (CONTROLLER_ID, "box_bridge")):
            args = command(user, role, ["3"])
            self.assertIn("--reuid=" + user, args)
            self.assertIn("--no-new-privs", args)
            self.assertIn("--bounding-set=-all", args)
            self.assertIn("-i", args)
            self.assertIn("-P", args)
            self.assertEqual(args[-2:], ["fornivo." + role, "3"])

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
        for module in (
            "guidance",
            "near",
            "box_cloud",
            "box_bridge",
            "box_session",
            "box_launch",
            "box_transfer",
            "box_reopen",
        ):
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
