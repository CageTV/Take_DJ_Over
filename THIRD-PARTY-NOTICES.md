# Third-party notices

Take DJ Over's own code is released under the MIT License (see `LICENSE`).
The release zip also carries programs and data made by other people. They keep
their own licenses, and the MIT License above does not change that.

| Component | Where | License | Notes |
|---|---|---|---|
| Node.js | `runtime\node.exe` (release zip only) | MIT-style, see nodejs.org | Runs the local server on `127.0.0.1`. |
| FFmpeg | `runtime\ffmpeg.exe` (release zip only) | The bundled build is a **GPL v3** build (`--enable-gpl --enable-version3`) | A separate program the app starts to convert audio and video Chrome cannot open. It is not linked into the app. Source and license: https://ffmpeg.org/ and the build site named in `ffmpeg -version`. |
| ONNX Runtime (`onnxruntime-node`, `onnxruntime-common`) | `vendor\node_modules` | MIT | Runs the stem-separation model. |
| UVR MDX-Net "Inst HQ 3" model | `models\UVR-MDX-NET-Inst_HQ_3.onnx` | Made by the Ultimate Vocal Remover project; its own terms apply | Used for the vocal/instrumental split. Check the model's source for its terms before reusing it elsewhere. |

If you redistribute the release zip, you are also redistributing these, so their
licenses apply to those parts. In particular the GPL requires that anyone who
receives the FFmpeg build can get its source: the link above is where it lives.

Sounds, tracks and videos you load into the app belong to you or their owners.
This project does not ship any music.
