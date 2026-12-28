# Contributing to Video Describer

Use Python 3.11 or 3.13 in a virtual environment. Install dependencies with
`python -m pip install -r requirements.txt`, then run
`python -m unittest discover -s tests -p "test*.py"` and `node --check static/app.js`.
Use synthetic media and mock provider calls. Keep credentials and local config out of Git.

Submit a signed pull request against main. Describe the user impact, tests and documentation changes.
Follow [Playbook Tier 2](https://github.com/solarssk/playbook/blob/v1.0.1/docs/tiers.md).
For releases, match VERSION to the changelog and tag the tested main commit only after CI passes.

To publish through a release PR, wait for CI, CodeQL and Verify standard on main.
Put `vX.Y.Z <full-tested-main-SHA>` on one line in `.github/release-target`
and merge that change alone. The publisher checks the previous main commit,
pushes and inspects the image tags, then creates the tag and release on that
tested commit. If main moves, update the target before merging. Existing tag
pushes still work.
