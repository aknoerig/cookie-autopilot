# Third-party notices

Cookie Autopilot's own code is under the MIT License (see `LICENSE`). The built extension also bundles:

## @duckduckgo/autoconsent

- Version: see `version_name` in the extension's manifest (currently 18.21.0)
- License: Mozilla Public License 2.0 (full text in `licenses/autoconsent-MPL-2.0.txt` in the built extension, and in `node_modules/@duckduckgo/autoconsent/LICENSE` after `npm install`)
- Source code: https://github.com/duckduckgo/autoconsent
- Bundled unmodified, including its rule files (`rules/rules.json`, `rules/compact-rules.json`). Cookie Autopilot only configures it (for example, it disables the hide-only rule `sourcepoint-top`).

## tldts and tldts-core

- Version: 7.6.6
- License: MIT
- Source code: https://github.com/remusao/tldts

```
Copyright (c) 2017 Thomas Parisot, 2018 Rémi Berson

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
 WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
