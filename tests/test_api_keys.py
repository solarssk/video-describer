import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import processor
import web_app


class ApiKeyHandlingTests(unittest.TestCase):
    def setUp(self):
        web_app.is_processing = False

    def test_settings_and_prompt_reset_return_only_public_config(self):
        cfg = {'connectors': {'test': {'api_key': 'synthetic'}}, 'output_language': 'en'}
        client = web_app.app.test_client()
        with patch.object(web_app.config_loader, 'load_config', return_value=cfg), \
                patch.object(web_app.config_loader, 'reset_system_prompt'), \
                patch.object(web_app.config_loader, 'set_output_language'):
            for response in (client.get('/config'), client.post('/config/reset', json={'what': 'prompt'})):
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()['config'], {'output_language': 'en'})
                self.assertNotIn(b'synthetic', response.data)
        self.assertIn('connectors', cfg)

    def test_start_rejects_legacy_inline_api_key(self):
        cfg = {
            'connectors': {'anthropic': {'api_key': ''}},
            'ai': {'provider': 'anthropic', 'anthropic': {}},
        }

        with tempfile.TemporaryDirectory() as media_dir, \
                patch.dict(web_app.os.environ, {}, clear=True), \
                patch('web_app.config_loader.load_config', return_value=cfg):
            response = web_app.app.test_client().post('/start', json={
                'path': media_dir,
                'analyze_images': True,
                'transcribe': False,
                'api_key': 'sk-ant-legacy-inline',
            })

        self.assertEqual(400, response.status_code)
        self.assertIn('Connectors tab', response.get_json()['error'])

    def test_batch_state_strips_all_api_key_fields(self):
        config = {
            'api_key': 'sk-ant-top-level',
            'ai': {
                'provider': 'anthropic',
                'anthropic': {'api_key': 'sk-ant-ai-section'},
            },
            'connectors': {
                'anthropic': {'api_key': 'sk-ant-connector'},
                'openai': {'api_key': 'sk-openai-connector'},
            },
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            state_path = Path(tmpdir) / 'batch_state.json'
            with patch.object(processor, 'BATCH_STATE_PATH', state_path):
                source_path = Path(tmpdir) / 'video.mp4'
                output_path = Path(tmpdir) / 'video.mp4.txt'
                processor._save_batch_state(
                    config=config,
                    files=[{
                        'uuid': 'file-1',
                        'path': str(source_path),
                        'output': str(output_path),
                        'status': 'pending',
                        'error': None,
                    }],
                    usage={'cost_usd': 0.01},
                    batch_id='batch-1',
                )
            saved_config = json.loads(state_path.read_text(encoding='utf-8'))['config']

        self.assertNotIn('api_key', saved_config)
        self.assertNotIn('api_key', saved_config['ai']['anthropic'])
        self.assertNotIn('api_key', saved_config['connectors']['anthropic'])
        self.assertNotIn('api_key', saved_config['connectors']['openai'])

    def test_start_rejects_second_request_while_worker_is_starting(self):
        cfg = {
            'connectors': {'anthropic': {'api_key': 'sk-ant-connector'}},
            'ai': {'provider': 'anthropic', 'anthropic': {}},
        }
        release_worker = threading.Event()
        worker_done = threading.Event()

        def wait_for_release(*_args, **_kwargs):
            release_worker.wait(timeout=2)
            worker_done.set()

        with tempfile.TemporaryDirectory() as media_dir, \
                patch('web_app.config_loader.load_config', return_value=cfg), \
                patch('web_app._run_processing', side_effect=wait_for_release):
            client = web_app.app.test_client()
            first = client.post('/start', json={
                'path': media_dir,
                'analyze_images': True,
                'transcribe': False,
            })
            second = client.post('/start', json={
                'path': media_dir,
                'analyze_images': True,
                'transcribe': False,
            })
            release_worker.set()
            self.assertTrue(worker_done.wait(timeout=2))

        self.assertEqual(200, first.status_code)
        self.assertEqual(400, second.status_code)
        self.assertEqual('Processing already in progress', second.get_json()['error'])


if __name__ == '__main__':
    unittest.main()
