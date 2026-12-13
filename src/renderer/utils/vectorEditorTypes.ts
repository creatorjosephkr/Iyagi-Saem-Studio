export type VectorTool =
  | 'select'
  | 'hand'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'polygon'
  | 'text';

export interface VectorBBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type VectorStrokeStyle = 'solid' | 'dashed' | 'dotted';

export interface VectorNodeBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Top-left (or origin) offset in artboard coordinates where (0, 0) is canvas center */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
  opacity: number; // 0..1
  fill: string; // 'none' or hex/css color
  stroke: string; // 'none' or hex/css color
  strokeWidth: number;
  strokeStyle: VectorStrokeStyle;
  fillRule?: 'nonzero' | 'evenodd';
}

export interface VectorRectNode extends VectorNodeBase {
  type: 'rect';
  width: number;
  height: number;
  rx: number; // corner radius
}

export interface VectorEllipseNode extends VectorNodeBase {
  type: 'ellipse';
  width: number;
  height: number;
}

export interface VectorLineNode extends VectorNodeBase {
  type: 'line';
  x2: number; // relative to (0,0)
  y2: number; // relative to (0,0)
}

export interface VectorPolygonNode extends VectorNodeBase {
  type: 'polygon';
  width: number;
  height: number;
  sides: number; // 3..12
  isStar?: boolean;
}

export interface VectorPathNode extends VectorNodeBase {
  type: 'path';
  d: string;
  width: number;
  height: number;
  /** Local offset of path bbox origin */
  pathOffsetX?: number;
  pathOffsetY?: number;
}

export interface VectorTextNode extends VectorNodeBase {
  type: 'text';
  text: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: 'normal' | 'bold';
  width: number;
  height: number;
}

export interface VectorImageNode extends VectorNodeBase {
  type: 'image';
  href: string;
  width: number;
  height: number;
}

export interface VectorGroupNode extends VectorNodeBase {
  type: 'group';
  children: VectorNode[];
  /** When present, this group acts as a clipping mask group using clipMask as its <clipPath> */
  clipMask?: VectorNode;
}

export type VectorNode =
  | VectorRectNode
  | VectorEllipseNode
  | VectorLineNode
  | VectorPolygonNode
  | VectorPathNode
  | VectorTextNode
  | VectorImageNode
  | VectorGroupNode;

export interface VectorDocument {
  width: number;
  height: number;
  defsHtml: string;
  nodes: VectorNode[];
}
