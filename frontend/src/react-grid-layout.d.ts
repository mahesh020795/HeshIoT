declare module "react-grid-layout/legacy" {
  import type { ComponentType, ReactNode } from "react";

  export type Layout = Array<{
    i: string;
    x: number;
    y: number;
    w: number;
    h: number;
    minW?: number;
    minH?: number;
  }>;

  export type GridLayoutProps = {
    className?: string;
    layout: Layout;
    cols: number;
    rowHeight: number;
    width?: number;
    margin?: [number, number];
    containerPadding?: [number, number];
    isDraggable?: boolean;
    isResizable?: boolean;
    resizeHandles?: string[];
    draggableHandle?: string;
    draggableCancel?: string;
    compactType?: "vertical" | "horizontal" | null;
    preventCollision?: boolean;
    allowOverlap?: boolean;
    onLayoutChange?: (layout: Layout) => void;
    onDragStop?: (layout: Layout, previous: Layout[number] | null, item: Layout[number] | null) => void;
    onResizeStop?: (layout: Layout, previous: Layout[number] | null, item: Layout[number] | null) => void;
    children?: ReactNode;
  };

  const GridLayout: ComponentType<GridLayoutProps>;
  export function WidthProvider(component: typeof GridLayout): ComponentType<Omit<GridLayoutProps, "width">>;
  export default GridLayout;
}
