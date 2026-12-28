import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import media_selection
import processor
import web_app


class WebSelectionTests(unittest.TestCase):
    def setUp(self):
        self.client = web_app.app.test_client()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(media_selection.clear)
        self.root = Path(folder.name).resolve()
        self.clip = self.root / 'clip.mp4'
        self.clip.touch()
        self.token = media_selection.register([self.clip])

    def test_only_tokens(self):
        for key in ('path', 'paths', 'paths[]', '_resolved_paths', 'output_dir'):
            for route in ('/start', '/convert'):
                for token in (self.token, None):
                    payload = {'selection_id': token, key: str(self.clip)}
                    self.assertEqual(self.client.post(route, json=payload).status_code, 400)
        for key in ('path', 'paths[]'):
            self.assertEqual(self.client.get('/folder-info', query_string={key: str(self.clip)}).status_code, 400)
        self.assertEqual(self.client.post('/start', json={'selection_id': []}).status_code, 400)
        preview = self.client.get('/folder-info', query_string={'selection_id': self.token})
        self.assertEqual(preview.json['count'], 1)

    def test_browser_boundaries(self):
        self.assertEqual(self.client.get('/config', headers={'Host': 'example.org'}).status_code, 400)
        self.assertEqual(self.client.post('/stop', headers={'Origin': 'https://example.org'}).status_code, 403)
        self.assertEqual(self.client.get('/pick-folder', headers={'Sec-Fetch-Site': 'cross-site'}).status_code, 403)

    def test_manual_root(self):
        folder = self.root / 'media'
        folder.mkdir()
        (folder / 'outside.mp4').symlink_to(self.clip)
        with patch.dict(os.environ, {'MEDIA_ROOT': str(folder)}):
            for name in ('outside.mp4', '../clip.mp4', str(self.clip), []):
                self.assertEqual(self.client.post('/select', json={'path': name}).status_code, 400)
            token = self.client.post('/select', json={'path': '.'}).json['selection_id']
            self.assertEqual(media_selection.lookup(token), [folder])
            self.assertEqual(self.client.get('/folder-info', query_string={'selection_id': token}).json['count'], 0)

    def test_manual_nested_selection(self):
        folder = self.root / 'day 1'
        folder.mkdir()
        clip = folder / 'sample.mp4'
        clip.touch()
        (self.root / 'alias').symlink_to(folder, target_is_directory=True)
        with patch.dict(os.environ, {'MEDIA_ROOT': str(self.root)}):
            for name in ('day 1/sample.mp4', str(clip)):
                token = self.client.post('/select', json={'path': name}).json['selection_id']
                self.assertEqual(media_selection.lookup(token), [clip])
            for name in ('alias/sample.mp4', 'day 1/../clip.mp4', 'missing'):
                self.assertEqual(self.client.post('/select', json={'path': name}).status_code, 400)

    def test_expiry_without_registration(self):
        with patch('media_selection.time.monotonic', side_effect=[0, 0, 3500, 3700, 7301]):
            token = media_selection.register([self.clip])
            self.assertTrue(media_selection.lookup(token))
            self.assertTrue(media_selection.lookup(token))
            self.assertIsNone(media_selection.lookup(token))

    def test_resume_after_restart(self):
        state = self.root / 'batch.json'
        with patch.object(processor, 'BATCH_STATE_PATH', state), patch.object(web_app, 'BATCH_STATE_PATH', state):
            with web_app.app.test_request_context('/start', json={'selection_id': self.token}):
                cfg = web_app._selection_config()
            processor._save_batch_state(cfg, [], {}, 'synthetic')
            self.assertNotIn(self.token, state.read_text())
            media_selection.clear()
            fresh = self.client.get('/batch-state').json['config']['selection_id']
            self.assertEqual(media_selection.lookup(fresh), [self.clip])
