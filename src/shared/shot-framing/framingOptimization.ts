/** Tiny damped least-squares system; residuals are dimensionless screen/log-lens errors. */
export function solveSystem(matrix: number[][], vector: number[]) {
    const rows = matrix.map((row, i) => [...row, vector[i]]);
    for (let col = 0; col < 3; col++) {
        let pivot = col;
        for (let i = col + 1; i < 3; i++)
            if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i;
        [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
        if (Math.abs(rows[col][col]) < 1e-12) return [0, 0, 0];
        const d = rows[col][col];
        for (let j = col; j <= 3; j++) rows[col][j] /= d;
        for (let i = 0; i < 3; i++) {
            if (i === col) continue;
            const factor = rows[i][col];
            for (let j = col; j <= 3; j++) rows[i][j] -= factor * rows[col][j];
        }
    }
    return rows.map((row) => row[3]);
}

interface FramingCandidate {
    values: number[];
    cost: number;
    visible: boolean;
}
export function polishFraming<Candidate extends FramingCandidate>(
    starts: number[][],
    dimensions: number,
    evaluate: (values: number[]) => Candidate,
    retain: (candidate: Candidate) => void
): void {
    for (const start of starts) {
        const simplex = [evaluate(start)];
        for (let axis = 0; axis < dimensions; axis++) {
            const values = [...start];
            values[axis] += 0.04;
            simplex.push(evaluate(values));
        }
        const rank = (candidate: Candidate) => candidate.cost + (candidate.visible ? 0 : 1000);
        for (let iteration = 0; iteration < 160; iteration++) {
            simplex.sort((a, b) => rank(a) - rank(b));
            const worst = simplex[dimensions];
            const centroid = start.map(
                (_, axis) =>
                    simplex.slice(0, dimensions).reduce((sum, item) => sum + item.values[axis], 0) /
                    dimensions
            );
            const trial = (factor: number) => {
                const candidate = evaluate(
                    centroid.map((value, axis) => value + factor * (value - worst.values[axis]))
                );
                retain(candidate);
                return candidate;
            };
            const reflected = trial(1);
            if (rank(reflected) < rank(simplex[0])) {
                const expanded = trial(2);
                simplex[dimensions] = rank(expanded) < rank(reflected) ? expanded : reflected;
            } else if (rank(reflected) < rank(simplex[dimensions - 1])) {
                simplex[dimensions] = reflected;
            } else {
                const contracted = trial(rank(reflected) < rank(worst) ? 0.5 : -0.5);
                if (rank(contracted) < Math.min(rank(reflected), rank(worst))) {
                    simplex[dimensions] = contracted;
                } else {
                    for (let i = 1; i <= dimensions; i++) {
                        simplex[i] = evaluate(
                            simplex[0].values.map(
                                (value, axis) => (value + simplex[i].values[axis]) / 2
                            )
                        );
                        retain(simplex[i]);
                    }
                }
            }
            if (
                Math.max(
                    ...simplex.map((item) =>
                        Math.hypot(
                            ...item.values.map((value, axis) => value - simplex[0].values[axis])
                        )
                    )
                ) < 1e-7
            )
                break;
        }
    }
}

export function distinctSeeds<T extends { values: number[] }>(
    seeds: number[][],
    evaluate: (input: number[]) => T
) {
    const visited = new Set<string>();
    return seeds.map(evaluate).filter((candidate) => {
        const key = candidate.values.join(',');
        if (visited.has(key)) return false;
        visited.add(key);
        return true;
    });
}
