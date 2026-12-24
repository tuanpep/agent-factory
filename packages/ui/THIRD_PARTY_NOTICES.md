# Third-party notices

The theme in `src/theme/` and the sign-in components use or adapt the following work.

## Ant Design colors and token names

- `@ant-design/colors` and `@ant-design/fast-color` generate the color ramps
  in `src/theme/palette.ts`. The cyan, yellow, lime, geekblue (Mantine
  `indigo`), purple (`grape`) and magenta (`pink`) ramps are Ant Design preset
  palettes.
- Token names such as `colorBgContainer` and `controlHeight` follow Ant
  Design's design token names.

MIT License — Copyright (c) 2018-present Ant UED, https://xtech.antfin.com/

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Mantine and Tabler Icons

Used as dependencies under the MIT License; see their packages in
`node_modules/@mantine/core/LICENSE` and `node_modules/@tabler/icons-react/LICENSE`.

## Provider logos

- The Google "G" in `src/components/provider-icon.tsx` is Google's, copied
  unmodified from the sign-in script Google serves at
  `https://accounts.google.com/gsi/client`. It is a Google trademark, not open
  source, and is used under Google's Sign in with Google branding guidelines
  (https://developers.google.com/identity/branding-guidelines).
- The GitHub mark is the `IconBrandGithubFilled` Tabler icon. GitHub and its
  mark are trademarks of GitHub, Inc.
