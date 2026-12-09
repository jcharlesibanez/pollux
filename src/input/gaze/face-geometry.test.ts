import { describe, expect, it } from "vitest";
import type { GazePoint } from "../../core/gaze-provider";
import { readFaceGeometry } from "./face-geometry";

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mesh(transform: (point: GazePoint) => GazePoint): GazePoint[] {
  const landmarks: GazePoint[] = [];
  landmarks[33] = transform({ x: 3, y: 4 });
  landmarks[133] = transform({ x: 5, y: 4 });
  landmarks[468] = transform({ x: 4.2, y: 4.1 });
  landmarks[159] = transform({ x: 4, y: 3.8 });
  landmarks[145] = transform({ x: 4, y: 4.4 });
  landmarks[362] = transform({ x: 7, y: 4 });
  landmarks[263] = transform({ x: 9, y: 4 });
  landmarks[473] = transform({ x: 8.2, y: 4.1 });
  landmarks[386] = transform({ x: 8, y: 3.6 });
  landmarks[374] = transform({ x: 8, y: 4.2 });
  return landmarks;
}

describe("face geometry", () => {
  it("preserves iris offsets after rolling, moving and scaling the face in a wide frame", () => {
    const aspectRatio = 2;
    const landmarks = mesh(({ x, y }) => ({ x: (24 - y) / 100, y: (x + 30) / 50 }));
    const geometry = readFaceGeometry(landmarks, identity, aspectRatio);
    expect(geometry?.eyes.x).toBeCloseTo(0.1);
    expect(geometry?.eyes.y).toBeCloseTo(0.05);
    expect(geometry?.eyeLids?.left?.center).toBeCloseTo(-0.05);
    expect(geometry?.eyeLids?.right?.center).toBeCloseTo(0.05);
    expect(geometry?.eyeLids?.right?.opening).toBeCloseTo(0.3);
  });

  it("reads head direction and converts the camera translation to image coordinates", () => {
    const yaw = 0.25;
    const pose = [
      Math.cos(yaw),
      0,
      -Math.sin(yaw),
      0,
      0,
      1,
      0,
      0,
      Math.sin(yaw),
      0,
      Math.cos(yaw),
      0,
      15,
      -3,
      -60,
      1,
    ];
    const geometry = readFaceGeometry(
      mesh((point) => point),
      pose,
      1,
    );
    expect(geometry?.head.x).toBeCloseTo(yaw);
    expect(geometry?.head.y).toBeCloseTo(0);
    expect(geometry?.cameraPose).toMatchObject({ x: 15, y: 3, depth: 60 });
  });

  it("labels per-eye offsets by the subject's left and right eyes", () => {
    const landmarks = mesh((point) => point);
    landmarks[468] = { x: 3.8, y: 4 };
    landmarks[473] = { x: 8.3, y: 4 };
    const geometry = readFaceGeometry(landmarks, identity, 1);
    expect(geometry?.eyeOffsets?.left?.x).toBeCloseTo(0.15);
    expect(geometry?.eyeOffsets?.right?.x).toBeCloseTo(-0.1);
    expect(geometry?.eyes.x).toBeCloseTo(0.025);
  });

  it("rotates each eye's 3D origin and gaze ray into camera coordinates", () => {
    const landmarks = mesh((point) => point);
    landmarks[468] = { x: 4, y: 4 };
    landmarks[473] = { x: 8, y: 4 };
    const yaw = 0.25;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const pose = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 10, -3, -60, 1];
    const rays = readFaceGeometry(landmarks, pose, 1)?.eyeRays;
    expect(rays?.left.origin.x).toBeGreaterThan(10);
    expect(rays?.right.origin.x).toBeLessThan(10);
    expect(rays?.left.origin.y).toBeCloseTo(3 - 2.625);
    expect(rays?.right.origin.depth).toBeLessThan(rays?.left.origin.depth ?? 0);
    expect(rays?.left.slope.x).toBeCloseTo(Math.tan(yaw));
    expect(rays?.right.slope.y).toBeCloseTo(0);
  });

  it("rejects results without the necessary landmarks or pose", () => {
    expect(readFaceGeometry([], identity, 1)).toBeNull();
    expect(
      readFaceGeometry(
        mesh((point) => point),
        [],
        1,
      ),
    ).toBeNull();
  });
});
