# Contributing to Video Describer

Use Python 3.11 or 3.13 in a virtual environment. Install dependencies with
`python -m pip install -r requirements.txt`, then run
`python -m unittest discover -s tests -p "test*.py"` and `node --check static/app.js`.
Use synthetic media and mock provider calls. Keep credentials and local config out of Git.

Submit a signed pull request against main. Describe the user impact, tests and documentation changes.
Follow [Playbook Tier 2](https://github.com/solarssk/playbook/blob/v1.0.1/docs/tiers.md).
For releases, match VERSION to the changelog and tag the tested main commit only after CI passes.
