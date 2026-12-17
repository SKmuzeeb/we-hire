# Kokoro speech assets

The local English interviewer voice uses the q8 ONNX model from
[`onnx-community/Kokoro-82M-v1.0-ONNX`](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX)
and the `am_fenrir` voice embedding distributed with `kokoro-js` 1.2.1.
Both are licensed under Apache-2.0. The license text is included beside this file.

The model is loaded from the app's same-origin `/models/` assets. Candidate
interview text is synthesized in the browser and is not sent to a speech API.
