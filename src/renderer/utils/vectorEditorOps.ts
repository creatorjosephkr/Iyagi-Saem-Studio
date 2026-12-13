import { v4 as uuidv4 } from 'uuid';
import type { VectorGroupNode, VectorNode } from './vectorEditorTypes';
import { getCombinedBounds, getNodeWorldBounds } from './vectorSvgCodec';

export function cloneNodeWithNewIds(node: VectorNode, offsetX = 0, offsetY = 0): VectorNode {
  if (node.type === 'group') {
    return {
      ...node,
      id: uuidv4(),
      x: node.x + offsetX,
      y: node.y + offsetY,
      children: node.children.map((c) => cloneNodeWithNewIds(c, 0, 0)),
      clipMask: node.clipMask ? cloneNodeWithNewIds(node.clipMask, 0, 0) : undefined,
    };
  }
  return {
    ...node,
    id: uuidv4(),
    x: node.x + offsetX,
    y: node.y + offsetY,
  };
}

export function applyStylePatchToNode(
  node: VectorNode,
  patch: Partial<Pick<VectorNode, 'fill' | 'stroke' | 'strokeWidth' | 'strokeStyle' | 'opacity'>>,
): VectorNode {
  if (node.type === 'group') {
    return {
      ...node,
      opacity: patch.opacity !== undefined ? patch.opacity : node.opacity,
      children: node.children.map((c) =>
        applyStylePatchToNode(c, {
          fill: patch.fill,
          stroke: patch.stroke,
          strokeWidth: patch.strokeWidth,
          strokeStyle: patch.strokeStyle,
        }),
      ),
    };
  }
  return {
    ...node,
    ...(patch.fill !== undefined ? { fill: patch.fill } : {}),
    ...(patch.stroke !== undefined ? { stroke: patch.stroke } : {}),
    ...(patch.strokeWidth !== undefined ? { strokeWidth: patch.strokeWidth } : {}),
    ...(patch.strokeStyle !== undefined ? { strokeStyle: patch.strokeStyle } : {}),
    ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
  };
}

export function groupSelectedNodes(
  nodes: VectorNode[],
  selectedIds: string[],
): { nodes: VectorNode[]; newSelectedIds: string[] } | null {
  if (selectedIds.length < 2) return null;
  const selSet = new Set(selectedIds);
  const selected = nodes.filter((n) => selSet.has(n.id));
  if (selected.length < 2) return null;

  let insertIdx = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (selSet.has(nodes[i].id)) insertIdx = i;
  }

  const groupId = uuidv4();
  const groupNode: VectorGroupNode = {
    id: groupId,
    type: 'group',
    name: `그룹 (${selected.length})`,
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    opacity: 1,
    fill: 'none',
    stroke: 'none',
    strokeWidth: 0,
    strokeStyle: 'solid',
    children: selected,
  };

  const remaining: VectorNode[] = [];
  let inserted = false;
  for (let i = 0; i < nodes.length; i++) {
    if (i === insertIdx) {
      remaining.push(groupNode);
      inserted = true;
    }
    if (!selSet.has(nodes[i].id)) {
      remaining.push(nodes[i]);
    }
  }
  if (!inserted) remaining.push(groupNode);

  return { nodes: remaining, newSelectedIds: [groupId] };
}

function bakeGroupOffsetIntoChild(group: VectorGroupNode, child: VectorNode): VectorNode {
  return {
    ...child,
    x: child.x + group.x,
    y: child.y + group.y,
    scaleX: child.scaleX * group.scaleX,
    scaleY: child.scaleY * group.scaleY,
    rotation: child.rotation + group.rotation,
    opacity: Math.max(0, Math.min(1, child.opacity * group.opacity)),
  };
}

export function ungroupSelectedNodes(
  nodes: VectorNode[],
  selectedIds: string[],
): { nodes: VectorNode[]; newSelectedIds: string[] } | null {
  const selSet = new Set(selectedIds);
  let changed = false;
  const nextNodes: VectorNode[] = [];
  const nextSelected: string[] = [];

  for (const n of nodes) {
    if (selSet.has(n.id) && n.type === 'group' && !n.clipMask) {
      changed = true;
      for (const child of n.children) {
        const baked = bakeGroupOffsetIntoChild(n, child);
        nextNodes.push(baked);
        nextSelected.push(baked.id);
      }
    } else {
      nextNodes.push(n);
      if (selSet.has(n.id)) nextSelected.push(n.id);
    }
  }

  return changed ? { nodes: nextNodes, newSelectedIds: nextSelected } : null;
}

export function makeClippingMaskFromSelection(
  nodes: VectorNode[],
  selectedIds: string[],
): { nodes: VectorNode[]; newSelectedIds: string[] } | null {
  if (selectedIds.length < 2) return null;
  const selSet = new Set(selectedIds);
  const selected = nodes.filter((n) => selSet.has(n.id));
  if (selected.length < 2) return null;

  // Topmost selected object acts as the clipping mask (Illustrator convention)
  const clipMask = selected[selected.length - 1];
  const contentChildren = selected.slice(0, -1);

  let insertIdx = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (selSet.has(nodes[i].id)) insertIdx = i;
  }

  const groupId = uuidv4();
  const clipGroup: VectorGroupNode = {
    id: groupId,
    type: 'group',
    name: `클리핑 마스크 (${clipMask.name})`,
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    opacity: 1,
    fill: 'none',
    stroke: 'none',
    strokeWidth: 0,
    strokeStyle: 'solid',
    children: contentChildren,
    clipMask,
  };

  const remaining: VectorNode[] = [];
  let inserted = false;
  for (let i = 0; i < nodes.length; i++) {
    if (i === insertIdx) {
      remaining.push(clipGroup);
      inserted = true;
    }
    if (!selSet.has(nodes[i].id)) {
      remaining.push(nodes[i]);
    }
  }
  if (!inserted) remaining.push(clipGroup);

  return { nodes: remaining, newSelectedIds: [groupId] };
}

export function releaseClippingMaskFromSelection(
  nodes: VectorNode[],
  selectedIds: string[],
): { nodes: VectorNode[]; newSelectedIds: string[] } | null {
  const selSet = new Set(selectedIds);
  let changed = false;
  const nextNodes: VectorNode[] = [];
  const nextSelected: string[] = [];

  for (const n of nodes) {
    if (selSet.has(n.id) && n.type === 'group' && n.clipMask) {
      changed = true;
      for (const child of n.children) {
        const baked = bakeGroupOffsetIntoChild(n, child);
        nextNodes.push(baked);
        nextSelected.push(baked.id);
      }
      const bakedMask = bakeGroupOffsetIntoChild(n, n.clipMask);
      nextNodes.push(bakedMask);
      nextSelected.push(bakedMask.id);
    } else {
      nextNodes.push(n);
      if (selSet.has(n.id)) nextSelected.push(n.id);
    }
  }

  return changed ? { nodes: nextNodes, newSelectedIds: nextSelected } : null;
}

export function reorderSelectedNodes(
  nodes: VectorNode[],
  selectedIds: string[],
  direction: 'front' | 'forward' | 'backward' | 'back',
): VectorNode[] {
  if (selectedIds.length === 0) return nodes;
  const selSet = new Set(selectedIds);
  const arr = [...nodes];

  if (direction === 'front') {
    const rest = arr.filter((n) => !selSet.has(n.id));
    const picked = arr.filter((n) => selSet.has(n.id));
    return [...rest, ...picked];
  }
  if (direction === 'back') {
    const rest = arr.filter((n) => !selSet.has(n.id));
    const picked = arr.filter((n) => selSet.has(n.id));
    return [...picked, ...rest];
  }
  if (direction === 'forward') {
    for (let i = arr.length - 2; i >= 0; i--) {
      if (selSet.has(arr[i].id) && !selSet.has(arr[i + 1].id)) {
        const tmp = arr[i];
        arr[i] = arr[i + 1];
        arr[i + 1] = tmp;
      }
    }
    return arr;
  }
  // backward
  for (let i = 1; i < arr.length; i++) {
    if (selSet.has(arr[i].id) && !selSet.has(arr[i - 1].id)) {
      const tmp = arr[i];
      arr[i] = arr[i - 1];
      arr[i - 1] = tmp;
    }
  }
  return arr;
}

export function alignSelectedNodes(
  nodes: VectorNode[],
  selectedIds: string[],
  alignment: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'canvasCenter',
): VectorNode[] {
  if (selectedIds.length === 0) return nodes;
  const selSet = new Set(selectedIds);
  const selected = nodes.filter((n) => selSet.has(n.id));
  const combined = getCombinedBounds(selected);
  if (!combined) return nodes;

  if (alignment === 'canvasCenter') {
    const dx = -(combined.x + combined.width / 2);
    const dy = -(combined.y + combined.height / 2);
    return nodes.map((n) => (selSet.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n));
  }

  return nodes.map((n) => {
    if (!selSet.has(n.id)) return n;
    const b = getNodeWorldBounds(n);
    if (alignment === 'left') return { ...n, x: n.x + (combined.x - b.x) };
    if (alignment === 'right')
      return { ...n, x: n.x + (combined.x + combined.width - (b.x + b.width)) };
    if (alignment === 'centerX')
      return {
        ...n,
        x: n.x + (combined.x + combined.width / 2 - (b.x + b.width / 2)),
      };
    if (alignment === 'top') return { ...n, y: n.y + (combined.y - b.y) };
    if (alignment === 'bottom')
      return { ...n, y: n.y + (combined.y + combined.height - (b.y + b.height)) };
    if (alignment === 'centerY')
      return {
        ...n,
        y: n.y + (combined.y + combined.height / 2 - (b.y + b.height / 2)),
      };
    return n;
  });
}
