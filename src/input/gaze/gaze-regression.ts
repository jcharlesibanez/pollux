import type { GazePoint } from "../../core/gaze-provider";

export interface GazeCoefficients {
  horizontal: number[];
  vertical: number[];
}

export function projectGaze({ horizontal, vertical }: GazeCoefficients, terms: readonly number[]) {
  const project = (coefficients: number[]) =>
    terms.reduce((sum, term, index) => sum + term * coefficients[index]!, 0);
  return { x: project(horizontal), y: project(vertical) };
}

/** Fits two outputs to the same features with a diagonal ridge penalty. */
export function regressGaze(
  rows: readonly { terms: readonly number[]; target: GazePoint }[],
  penalty: readonly number[],
): GazeCoefficients | null {
  const columns = penalty.length;
  const matrix = Array.from({ length: columns }, (_, i) =>
    Array.from({ length: columns + 2 }, (_, j) => (i === j ? penalty[i]! : 0)),
  );
  for (const { terms, target } of rows) {
    const outputs = [...terms, target.x, target.y];
    terms.forEach((term, index) => {
      matrix[index] = matrix[index]!.map((previous, j) => previous + term * outputs[j]!);
    });
  }

  // Eliminate both output columns together and pivot on the strongest remaining row.
  for (let index = 0; index < columns; index++) {
    let pivot = index;
    for (let row = index + 1; row < columns; row++) {
      if (Math.abs(matrix[row]![index]!) > Math.abs(matrix[pivot]![index]!)) pivot = row;
    }
    const row = matrix[pivot]!;
    const divisor = row[index]!;
    if (!Number.isFinite(divisor) || Math.abs(divisor) <= Number.EPSILON) return null;
    matrix[pivot] = matrix[index]!;
    matrix[index] = row.map((value) => value / divisor);
    for (let other = 0; other < columns; other++) {
      if (other === index) continue;
      const factor = matrix[other]![index]!;
      matrix[other] = matrix[other]!.map((value, i) => value - factor * matrix[index]![i]!);
    }
  }
  return {
    horizontal: matrix.map((row) => row[columns]!),
    vertical: matrix.map((row) => row[columns + 1]!),
  };
}
