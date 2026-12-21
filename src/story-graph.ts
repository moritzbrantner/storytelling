import type {
  ResolvedStoryPath,
  StoryChoice,
  StoryDocument,
  StoryHistoryEntry,
  StoryNode,
  StoryNodeData,
  StoryState,
  StoryStateHooks,
  StorySnapshot,
} from "./story-model";
import { getStoryNodeEntries } from "./story-node-tree";
import { assertStoryDocument, createStoryChoiceResolver } from "./story-validation";
import {
  applyStoryChoiceState,
  applyStoryNodeState,
  canEnterStoryNode,
  createInitialStoryState,
  createStorySnapshot,
  isStoryChoiceVisible,
  isStoryChoiceEnabled,
} from "./story-state-engine";

export type StoryGraphEdge<
  TData extends StoryNodeData = StoryNodeData,
  TState extends StoryState = StoryState,
> = {
  id: string;
  source: StoryNode<TData, TState>;
  target: StoryNode<TData, TState>;
  choice: StoryChoice<TData, TState>;
  kind: "choice" | "next";
  disabled: boolean;
  conditional: boolean;
};

export type CompiledStoryNode<
  TData extends StoryNodeData = StoryNodeData,
  TState extends StoryState = StoryState,
> = {
  node: StoryNode<TData, TState>;
  incoming: StoryGraphEdge<TData, TState>[];
  outgoing: StoryGraphEdge<TData, TState>[];
};

export type CompiledStory<
  TData extends StoryNodeData = StoryNodeData,
  TState extends StoryState = StoryState,
> = {
  story: StoryDocument<TData, TState>;
  openingNode: StoryNode<TData, TState>;
  nodeLookup: ReadonlyMap<string, StoryNode<TData, TState>>;
  nodes: CompiledStoryNode<TData, TState>[];
  edges: StoryGraphEdge<TData, TState>[];
};

export type EnumerateStoryPathsOptions<
  TData extends StoryNodeData = StoryNodeData,
  TState extends StoryState = StoryState,
> = {
  includeDisabledChoices?: boolean;
  defaultState?: TState;
  hooks?: StoryStateHooks<TData, TState>;
  maxDepth?: number;
  maxPaths?: number;
};

export type EnumeratedStoryPath<
  TData extends StoryNodeData = StoryNodeData,
  TState extends StoryState = StoryState,
> = ResolvedStoryPath<TData, TState> & {
  choiceIds: string[];
  state: TState;
  snapshot: StorySnapshot<TData, TState>;
};

function getChoiceKind<TData extends StoryNodeData>(node: StoryNode<TData>) {
  return node.choices && node.choices.length > 0 ? "choice" : "next";
}

export function compileStory<TData extends StoryNodeData, TState extends StoryState = StoryState>(
  input: StoryDocument<TData, TState>,
): CompiledStory<TData, TState> {
  const story = assertStoryDocument(input);
  const nodeEntries = getStoryNodeEntries(story);
  const nodeLookup = new Map(nodeEntries.map((entry) => [entry.nodeId, entry.node] as const));
  const choicesFor = createStoryChoiceResolver(story, nodeEntries);
  const compiledNodes = new Map<string, CompiledStoryNode<TData, TState>>();
  const edges: StoryGraphEdge<TData, TState>[] = [];

  for (const { node } of nodeEntries) {
    compiledNodes.set(node.id, {
      node,
      incoming: [],
      outgoing: [],
    });
  }

  for (const { node: source } of nodeEntries) {
    const kind = getChoiceKind(source);

    for (const choice of choicesFor(source)) {
      const target = nodeLookup.get(choice.target);
      if (!target) continue;

      const edge: StoryGraphEdge<TData, TState> = {
        id: `${source.id}:${choice.id}`,
        source,
        target,
        choice,
        kind,
        disabled: Boolean(choice.disabled),
        conditional: Boolean(choice.hidden),
      };

      edges.push(edge);
      compiledNodes.get(source.id)?.outgoing.push(edge);
      compiledNodes.get(target.id)?.incoming.push(edge);
    }
  }

  return {
    story,
    openingNode: nodeLookup.get(story.openingNodeId)!,
    nodeLookup,
    nodes: Array.from(compiledNodes.values()),
    edges,
  };
}

export function getStoryBranches<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(compiledStory: CompiledStory<TData, TState>) {
  return compiledStory.nodes
    .filter((entry) => entry.outgoing.filter((edge) => !edge.disabled).length > 1)
    .map((entry) => entry.node);
}

export function getStoryEndings<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(compiledStory: CompiledStory<TData, TState>) {
  return compiledStory.nodes
    .filter((entry) => entry.outgoing.length === 0)
    .map((entry) => entry.node);
}

export function enumerateStoryPaths<
  TData extends StoryNodeData,
  TState extends StoryState = StoryState,
>(
  input: StoryDocument<TData, TState>,
  options: EnumerateStoryPathsOptions<TData, TState> = {},
): EnumeratedStoryPath<TData, TState>[] {
  const compiledStory = compileStory(input);
  const nodeEntries = new Map(compiledStory.nodes.map((entry) => [entry.node.id, entry] as const));
  const maxDepth = options.maxDepth ?? compiledStory.nodes.length;
  const maxPaths = options.maxPaths ?? 1000;
  const paths: EnumeratedStoryPath<TData, TState>[] = [];
  const openingState = applyStoryNodeState(
    compiledStory.story,
    compiledStory.openingNode,
    [],
    createInitialStoryState(compiledStory.story, {
      defaultState: options.defaultState,
      hooks: options.hooks,
    }),
    options.hooks,
  );

  const nodes: StoryNode<TData, TState>[] = [];
  const history: StoryHistoryEntry<TData, TState>[] = [];
  const choiceIds: string[] = [];
  const pending: Iterator<StoryGraphEdge<TData, TState>>[] = [];

  function enter(node: StoryNode<TData, TState>, state: TState, choiceId?: string) {
    nodes.push(node);
    history.push({
      nodeId: node.id,
      ...(choiceId === undefined ? {} : { choiceId }),
      data: node.data,
      state,
    });
    if (choiceId !== undefined) choiceIds.push(choiceId);

    const outgoing = nodeEntries.get(node.id)!.outgoing;
    let edges = outgoing;
    if (!options.includeDisabledChoices && outgoing.length) {
      const context = options.hooks ? history.slice() : history;
      edges = outgoing
        .filter(({ choice }) =>
          isStoryChoiceVisible(compiledStory.story, node, choice, context, state, options.hooks),
        )
        .filter(({ choice }) =>
          isStoryChoiceEnabled(compiledStory.story, node, choice, context, state, options.hooks),
        );
    }

    if (!edges.length || nodes.length >= maxDepth) {
      const snapshot = createStorySnapshot(node.id, history.slice(), state);
      paths.push({
        nodes: nodes.slice(),
        history: snapshot.history,
        currentNode: node,
        completed: outgoing.length === 0,
        choiceIds: choiceIds.slice(),
        state,
        snapshot,
      });
      edges = [];
    }
    pending.push(edges.values());
  }

  if (maxPaths <= 0) return paths;
  enter(compiledStory.openingNode, openingState);
  while (pending.length && paths.length < maxPaths) {
    const next = pending[pending.length - 1].next();
    if (next.done) {
      pending.pop();
      nodes.pop();
      history.pop();
      choiceIds.pop();
      continue;
    }

    const { source, target, choice } = next.value;
    const state = history[history.length - 1].state!;
    // Hooks may retain their input history. Keep the mutable DFS path private.
    const context = options.hooks ? history.slice() : history;
    const choiceState = applyStoryChoiceState(
      compiledStory.story,
      source,
      choice,
      context,
      state,
      options.hooks,
    );
    if (!canEnterStoryNode(compiledStory.story, target, context, choiceState, options.hooks)) {
      continue;
    }
    const nextState = options.hooks?.applyNode
      ? applyStoryNodeState(
          compiledStory.story,
          target,
          [...context, { nodeId: target.id, choiceId: choice.id, data: target.data }],
          choiceState,
          options.hooks,
        )
      : choiceState;
    enter(target, nextState, choice.id);
  }

  return paths;
}
