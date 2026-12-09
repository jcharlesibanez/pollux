# MediaPipe Face Landmarker

`face-landmarker.task` is Google's unmodified MediaPipe Face Landmarker float16 v1 model bundle.
The model and the `@mediapipe/tasks-vision` runtime are licensed under Apache-2.0.
The application build includes the runtime's `LICENSE` and `NOTICE` in `licenses/mediapipe/`.

- [Official model download](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)
- [Model card and license](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker)
- SHA-256 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`

The 3D projection uses eye-corner midpoints and width derived from MediaPipe's canonical mesh.
The face transform estimates those positions in the webcam's coordinate system.
[Canonical face mesh](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj) · [MediaPipe face geometry](https://github.com/google-ai-edge/mediapipe/wiki/MediaPipe-Face-Mesh#face-geometry-module)
