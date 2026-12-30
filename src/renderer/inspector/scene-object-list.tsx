import { Box, ChevronDown, ChevronRight, Crosshair, Eye, EyeOff, Folder } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { DisplayedProject, SceneObject } from '../../shared/project';
import { sceneObjects } from '../../shared/project';
import { objectTree, subtreeIds } from '../../shared/object-hierarchy';
import { useLanguage } from '../i18n/language';
import { Button } from '../components/ui/button';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import type { CameraPort } from '../preview/shot-preview';

function ObjectListAction({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <ViewportTooltip label={label}>
    <Button type="button" variant="ghost" size="icon-xs" aria-label={label} {...props}/>
  </ViewportTooltip>;
}

function toggled<T>(previous: Set<T>, id: T) {
  const next = new Set(previous);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function useSceneObjectList(project: DisplayedProject, port: CameraPort | null) {
  const tree = useMemo(() => objectTree(sceneObjects(project)), [
    project.modeling, project.island, project.boxes, project.assetInstances, project.webScene
  ]);
  const [hidden, setHidden] = useState(new Set<string>());
  const areas = project.webScene ? project.webScene.areas : project.areas;
  const [hiddenAreas, setHiddenAreas] = useState(new Set<string | undefined>());
  const effective = useMemo(() => {
    const roots = [...hidden].filter(id => tree.byId.has(id));
    if (areas?.length) {
      for (const id of hiddenAreas) {
        for (const root of tree.areaRoots.get(id) ?? []) roots.push(root);
      }
    }
    return subtreeIds(tree.children, roots);
  }, [hidden, hiddenAreas, tree, areas]);
  useLayoutEffect(() => { port?.setEditorHidden?.(effective); }, [port, effective]);
  return { tree, areas, hiddenAreas, toggleArea: (id: string | undefined) => setHiddenAreas(previous => toggled(previous, id)),
    hidden: effective, toggle: (id: string) => setHidden(previous => toggled(previous, id)),
    restore: () => { setHidden(new Set()); setHiddenAreas(new Set()); } };
}

type Props = {
  list: ReturnType<typeof useSceneObjectList>; selected?: string; locked: boolean; focusLocked: boolean; active: boolean;
  generating: boolean; inspection?: { id: string };
  select(id: string): void; focus(object: SceneObject | undefined, ids: string[]): void; port: CameraPort | null;
};

export function SceneObjectList({ list, selected, locked, focusLocked, active, generating, inspection, select, focus, port }: Props) {
  const { t } = useLanguage();
  const { tree, hidden } = list;
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const [collapsedAreas, setCollapsedAreas] = useState(new Set<string | undefined>());
  const container = useRef<HTMLUListElement>(null);
  const lastRevealed = useRef<string | Props['inspection']>(undefined);
  const wasGenerating = useRef(generating);
  const selectedObject = selected ? tree.byId.get(selected) : undefined;
  const grouped = !!list.areas?.length;
  useLayoutEffect(() => {
    const handoff = wasGenerating.current && !generating;
    wasGenerating.current = generating;
    if (!selectedObject || (generating && !inspection)) {
      if (!generating) lastRevealed.current = undefined;
      return;
    }
    if (!active && !handoff) return;
    const parents: string[] = [];
    for (let parent = selectedObject.parentId; parent; parent = tree.byId.get(parent)?.parentId) parents.push(parent);
    const root = parents.length ? tree.byId.get(parents[parents.length - 1]) : selectedObject;
    const areaId = root?.areaId;
    // A build can select, move or reparent an object in every batch. Only a
    // new local inspection should reveal a branch the viewer has collapsed.
    const reveal = generating ? inspection : JSON.stringify([grouped, areaId, parents, selectedObject.objectId]);
    if (lastRevealed.current === reveal) return;
    lastRevealed.current = reveal;
    if (handoff) return;
    if (grouped) setCollapsedAreas(previous => previous.has(areaId) ? toggled(previous, areaId) : previous);
    setExpanded(previous => {
      if (parents.every(id => previous.get(id) === true)) return previous;
      const next = new Map(previous);
      for (const id of parents) next.set(id, true);
      return next;
    });
  }, [selectedObject, tree, grouped, generating, inspection, active]);
  const selectedId = active ? selectedObject?.objectId : undefined;
  useLayoutEffect(() => {
    if (!selectedId) return;
    const frame = requestAnimationFrame(() => container.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);
  useEffect(() => () => port?.hoverObject?.(), [port, active]);

  function row(id: string, depth: number, hiddenAncestor?: string): React.ReactNode {
    const object = tree.byId.get(id)!;
    const children = tree.children.get(id);
    const isHidden = hidden.has(id);
    const unavailable = 'visible' in object && !object.visible;
    const open = expanded.get(id) ?? (depth === 0);
    const name = object.name;
    const reason = hiddenAncestor ? t('objectList.inherited', { name: hiddenAncestor }) : unavailable ? t('objectList.invisible') : undefined;
    const eyeLabel = t(isHidden ? 'objectList.show' : 'objectList.hide', { name });
    const focusLabel = t('objectList.focus', { name });
    return <li key={id}>
      <div className="scene-object-row" aria-current={selected === id} data-muted={isHidden || unavailable || undefined}
        style={{ paddingInlineStart: 4 + Math.min(depth, 10) * 14 }} title={reason}>
        {children ? <ObjectListAction aria-expanded={open} label={name}
          onClick={() => setExpanded(previous => new Map(previous).set(id, !open))}>{open ? <ChevronDown/> : <ChevronRight/>}</ObjectListAction>
          : <span className="scene-object-indent"/>}
        <Button type="button" variant="ghost" size="xs" className="scene-object-name" title={name} disabled={focusLocked} onClick={() => select(id)}
          onPointerEnter={() => port?.hoverObject?.(isHidden || unavailable ? undefined : id)} onPointerLeave={() => port?.hoverObject?.()}>
          <Box/><span>{name}</span>
        </Button>
        <ObjectListAction disabled={focusLocked || isHidden || unavailable} label={focusLabel}
          onClick={() => focus(object, [...subtreeIds(tree.children, [id])].filter(visibleMember))}>
          <Crosshair/>
        </ObjectListAction>
        <ObjectListAction disabled={locked || !!hiddenAncestor || unavailable} label={reason ?? eyeLabel}
          onClick={() => list.toggle(id)}>{isHidden || unavailable ? <EyeOff/> : <Eye/>}</ObjectListAction>
      </div>
      {children && open && <ul>{children.map(child => row(child, depth + 1, hiddenAncestor ?? (isHidden ? name : undefined)))}</ul>}
    </li>;
  }
  function visibleMember(id: string) {
    const object = tree.byId.get(id)!;
    return !hidden.has(id) && (!('visible' in object) || object.visible);
  }
  function hasVisibleMember(id: string): boolean {
    if (hidden.has(id)) return false;
    return visibleMember(id) || !!tree.children.get(id)?.some(hasVisibleMember);
  }
  function areaRow(area: { id?: string; name: string }) {
    const roots = tree.areaRoots.get(area.id);
    if (!roots?.length) return null;
    const open = !collapsedAreas.has(area.id);
    const isHidden = list.hiddenAreas.has(area.id);
    const canFocus = !focusLocked && roots.some(hasVisibleMember);
    const expand = () => setCollapsedAreas(previous => toggled(previous, area.id));
    const focusLabel = t('objectList.focus', { name: area.name });
    const eyeLabel = t(isHidden ? 'objectList.show' : 'objectList.hide', { name: area.name });
    return <li key={area.id ?? ''}>
      <div className="scene-object-row" data-muted={isHidden || undefined}>
        <ObjectListAction aria-expanded={open} label={area.name} onClick={expand}>{open ? <ChevronDown/> : <ChevronRight/>}</ObjectListAction>
        <Button type="button" variant="ghost" size="xs" className="scene-object-name" title={area.name} aria-expanded={open} onClick={expand}>
          <Folder/><span>{area.name}</span>
        </Button>
        <ObjectListAction disabled={!canFocus} label={focusLabel}
          onClick={() => focus(undefined, [...subtreeIds(tree.children, roots)].filter(visibleMember))}><Crosshair/></ObjectListAction>
        <ObjectListAction disabled={locked} label={eyeLabel} onClick={() => list.toggleArea(area.id)}>
          {isHidden ? <EyeOff/> : <Eye/>}
        </ObjectListAction>
      </div>
      {open && <ul>{roots.map(id => row(id, 1, isHidden ? area.name : undefined))}</ul>}
    </li>;
  }
  return <aside className="scene-object-list" aria-label={t('objectList.tab')}>
    <header><span>{t('objectList.count', { count: tree.byId.size })}</span>
      <Button type="button" variant="ghost" size="xs" disabled={locked || !hidden.size} onClick={list.restore}>{t('objectList.restore')}</Button></header>
    <ul ref={container}>{list.areas?.length
      ? <>{list.areas.map(areaRow)}{areaRow({ name: t('objectList.unassigned') })}</>
      : tree.areaRoots.get(undefined)?.map(id => row(id, 0))}</ul>
  </aside>;
}
