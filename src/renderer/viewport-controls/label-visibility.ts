const CELL_SIZE = 64;

export interface ProjectedLabel {
    x: number;
    y: number;
    width: number;
    height: number;
    selected: boolean;
    previouslyVisible?: boolean;
    hovered?: boolean;
}

interface LabelRect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export function getVisibleLabels<T extends ProjectedLabel>(
    labels: readonly T[],
    viewport: { x: number; y: number }
) {
    const visible = new Set<T>();
    const grid = new Map<number, LabelRect[]>();
    const columns = Math.ceil(viewport.x / CELL_SIZE);

    const tryPlace = (label: T, clearance = 0) => {
        // The label is centered horizontally and sits above its anchor.
        const rect = {
            left: Math.max(0, label.x - label.width / 2),
            right: Math.min(viewport.x, label.x + label.width / 2),
            top: Math.max(0, label.y - label.height),
            bottom: Math.min(viewport.y, label.y),
        };
        if (rect.left >= rect.right || rect.top >= rect.bottom) return;
        rect.left = Math.max(0, rect.left - clearance);
        rect.right = Math.min(viewport.x, rect.right + clearance);
        rect.top = Math.max(0, rect.top - clearance);
        rect.bottom = Math.min(viewport.y, rect.bottom + clearance);

        const firstColumn = Math.floor(rect.left / CELL_SIZE);
        const endColumn = Math.ceil(rect.right / CELL_SIZE);
        const firstRow = Math.floor(rect.top / CELL_SIZE);
        const endRow = Math.ceil(rect.bottom / CELL_SIZE);
        const cells: LabelRect[][] = [];
        for (let row = firstRow; row < endRow; row++) {
            const rowStart = row * columns;
            for (let column = firstColumn; column < endColumn; column++) {
                const index = rowStart + column;
                let cell = grid.get(index);
                if (!cell) {
                    cell = [];
                    grid.set(index, cell);
                }
                if (
                    cell.some(
                        (other) =>
                            rect.left < other.right &&
                            rect.right > other.left &&
                            rect.top < other.bottom &&
                            rect.bottom > other.top
                    )
                )
                    return;
                cells.push(cell);
            }
        }
        cells.forEach((cell) => cell.push(rect));
        visible.add(label);
    };

    // Retain the last frame's labels while they fit. Newly entering labels need
    // a small gap before they can take a place during an orbit.
    labels.forEach((label) => {
        if (label.hovered) tryPlace(label);
    });
    labels.forEach((label) => {
        if (!label.hovered && label.selected) tryPlace(label);
    });
    labels.forEach((label) => {
        if (!label.hovered && !label.selected && label.previouslyVisible) tryPlace(label, 3);
    });
    labels.forEach((label) => {
        if (!label.hovered && !label.selected && !label.previouslyVisible) tryPlace(label, 6);
    });
    return visible;
}
