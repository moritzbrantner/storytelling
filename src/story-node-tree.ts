import type {
  StoryDocument,
  StoryNode,
  StoryNodeData,
  StoryNodeTreeEntry,
  StoryState,
} from "./story-model";

export function getStoryNodeEntries<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(story: StoryDocument<TData, TState>): StoryNodeTreeEntry<TData, TState>[] {
  const entries: StoryNodeTreeEntry<TData, TState>[] = [];

  const visit = (
    node: StoryNode<TData, TState>,
    indexPath: number[],
    path: string,
    ancestorNodeIds: string[],
    parentNodeId?: string,
  ) => {
    const entry: StoryNodeTreeEntry<TData, TState> = {
      node,
      nodeId: node.id,
      parentNodeId,
      ancestorNodeIds,
      depth: ancestorNodeIds.length,
      index: entries.length,
      indexPath,
      path,
    };

    entries.push(entry);

    node.children?.forEach((child, childIndex) => {
      visit(
        child,
        [...indexPath, childIndex],
        `${path}.children.${childIndex}`,
        [...ancestorNodeIds, node.id],
        node.id,
      );
    });
  };

  story.nodes.forEach((node, nodeIndex) => {
    visit(node, [nodeIndex], `nodes.${nodeIndex}`, [], undefined);
  });

  return entries;
}

export function getStoryNodes<TData extends StoryNodeData, TState extends StoryState = StoryState>(
  story: StoryDocument<TData, TState>,
): StoryNode<TData, TState>[] {
  return getStoryNodeEntries(story).map((entry) => entry.node);
}

export function createStoryNodeLookup<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(story: StoryDocument<TData, TState>): Map<string, StoryNode<TData, TState>> {
  return new Map(getStoryNodeEntries(story).map((entry) => [entry.nodeId, entry.node] as const));
}

export function createStoryNodeEntryLookup<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(story: StoryDocument<TData, TState>): Map<string, StoryNodeTreeEntry<TData, TState>> {
  return new Map(getStoryNodeEntries(story).map((entry) => [entry.nodeId, entry] as const));
}

export function getStoryNodeEntry<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(story: StoryDocument<TData, TState>, nodeId: string): StoryNodeTreeEntry<TData, TState> {
  const entry = createStoryNodeEntryLookup(story).get(nodeId);

  if (!entry) {
    throw new Error(`Story "${story.id}" does not contain node "${nodeId}".`);
  }

  return entry;
}

// A child continues to its next sibling, or inherits the continuation after
// its parent. Top-level nodes never advance to their siblings implicitly.
export function createStoryContinuationLookup<
  TData extends StoryNodeData,
  TState extends StoryState,
>(entries: StoryNodeTreeEntry<TData, TState>[]) {
  const targets = new Map<StoryNode<TData, TState>, string | undefined>();
  const parents: StoryNode<TData, TState>[] = [];
  for (const { node, depth, indexPath } of entries) {
    const parent = parents[depth - 1];
    const sibling = parent?.children?.[indexPath[depth] + 1];
    const inherited = parent?.id ? (sibling?.id ?? targets.get(parent)) : undefined;
    targets.set(node, node.next || inherited);
    parents[depth] = node;
  }
  return targets;
}
