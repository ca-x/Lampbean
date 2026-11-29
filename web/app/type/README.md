# Bundled reading fonts

The reader serves every font from the library origin. Source Serif 4, Source Sans 3 and Nunito come from the versions in the npm lockfile. Their normal and italic variable fonts include the Unicode ranges supplied by Fontsource.

| Reading face | Upstream release | Bundled files |
| --- | --- | --- |
| Helix Mono | [v1.0](https://github.com/HelixDB/helix-mono/releases/tag/v1.0) | Original regular, italic, bold and bold italic WOFF2 |
| LXGW WenKai | [v1.530](https://github.com/lxgw/LxgwWenKai/releases/tag/v1.530) | Regular webfont subset |
| Maple Mono CN | [v7.9](https://github.com/subframe7536/maple-font/releases/tag/v7.9) | Regular webfont subset of the unhinted CN edition |

The two Chinese fonts include available characters from GB 2312 and Big5, Latin, kana and punctuation. The system supplies glyphs outside these subsets. The original SIL Open Font Licenses accompany the fonts in the distribution.

To regenerate the named faces, download the three upstream release archives/files listed below and run the maintainer script with FontTools and Brotli. It checks the upstream SHA-256 digests before subsetting. Application builds use the checked-in webfonts directly.

```sh
python web/app/type/prepare-fonts.py HelixMono-1.0.zip LXGWWenKai-Regular.ttf MapleMono-CN-unhinted.zip
```

The build also scopes Readium CSS WebPub settings to the publication article. Fixed PDF pages retain PDF.js text metrics and embedded fonts. [Readium CSS](https://github.com/readium/css)
