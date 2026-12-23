import { expect, test } from "vitest";
import {
  resolveStoryPath,
  serializeStorySnapshot,
  enumerateStoryPaths,
  validateStoryDocument,
  type StoryDocument,
  type StoryNodeData,
} from "./core";

function chain(length: number): StoryDocument {
  return {
    id: "chain",
    title: "Chain",
    openingNodeId: "n0",
    nodes: Array.from({ length }, (_, i) => ({
      id: `n${i}`,
      title: `Step ${i}`,
      next: i + 1 < length ? `n${i + 1}` : undefined,
    })),
  };
}

test("a long published route validates and enumerates through the final step", () => {
  const story = chain(12000);
  const [path] = enumerateStoryPaths(story);
  expect(path.completed).toBe(true);
  expect(path.nodes).toHaveLength(story.nodes.length);
  expect(path.choiceIds).toHaveLength(story.nodes.length - 1);
  expect(path.snapshot.history.at(-1)?.nodeId).toBe("n11999");
});

test("cycle diagnostics preserve root prefixes, edge order and disconnected components", () => {
  const story = chain(5);
  story.nodes[2].next = undefined;
  story.nodes[2].choices = [
    { id: "loop", label: "Loop", target: "n1" },
    { id: "again", label: "Again", target: "n0" },
  ];
  story.nodes[4].next = "n3";
  expect(validateStoryDocument(story).map(({ code, trail }) => [code, trail])).toEqual([
    ["story-cycle", ["n0", "n1", "n2", "n1"]],
    ["story-cycle", ["n0", "n1", "n2", "n0"]],
    ["story-cycle", ["n3", "n4", "n3"]],
  ]);
});

test("a path budget stops sibling reducers and leaves hook histories intact", () => {
  const story = chain(3);
  story.nodes[0].next = undefined;
  story.nodes[0].choices = [
    { id: "first", label: "First", target: "n1" },
    { id: "second", label: "Second", target: "n2" },
  ];
  const applied: string[] = [];
  const histories: { nodeId: string }[][] = [];
  const paths = enumerateStoryPaths(story, {
    maxPaths: 1,
    hooks: {
      applyChoice: ({ history, choice, state }) => {
        histories.push(history);
        applied.push(choice!.id);
        return state;
      },
    },
  });
  expect(paths.map((path) => path.choiceIds)).toEqual([["first", "n1__continue"]]);
  expect(applied).toEqual(["first", "n1__continue"]);
  expect(histories.map((history) => history.map((entry) => entry.nodeId))).toEqual([
    ["n0"],
    ["n0", "n1"],
  ]);
});

test("nested endings inherit siblings and parent exits without crossing top-level roots", () => {
  const story: StoryDocument = {
    id: "tour",
    title: "Tour",
    openingNodeId: "intro",
    nodes: [
      {
        id: "intro",
        title: "Intro",
        next: "end",
        children: [
          { id: "section", title: "Section", children: [{ id: "a", title: "A" }] },
          { id: "appendix", title: "Appendix", children: [{ id: "b", title: "B" }] },
        ],
      },
      { id: "end", title: "End" },
      { id: "other", title: "Other" },
    ],
  };
  const expected = ["intro", "section", "a", "appendix", "b", "end"];
  expect(enumerateStoryPaths(story)[0].nodes.map((node) => node.id)).toEqual(expected);
  expect(
    resolveStoryPath(story, { autoAdvanceLinearNodes: true }).nodes.map((node) => node.id),
  ).toEqual(expected);
  story.nodes[0].next = "other";
  expect(enumerateStoryPaths(story)[0].currentNode.id).toBe("other");
});

test("depth limits keep independent histories on branches that share a target", () => {
  const story = chain(3);
  story.nodes[0].next = undefined;
  story.nodes[0].choices = ["red", "ignored", "blue"].map((id) => ({
    id,
    label: id,
    target: "n1",
  }));
  const paths = enumerateStoryPaths(story, {
    maxDepth: 2,
    hooks: {
      applyChoice: ({ choice }) => ({ color: choice!.id }),
      canEnterNode: ({ state }) => state.color !== "ignored",
      applyNode: ({ state, history }) => ({ ...state, depth: history.length }),
    },
  });
  expect(paths.map(({ completed, state }) => [completed, state])).toEqual([
    [false, { color: "red", depth: 2 }],
    [false, { color: "blue", depth: 2 }],
  ]);
  expect(paths.map(({ snapshot }) => snapshot.history[1].choiceId)).toEqual(["red", "blue"]);
});

test("enumerating a route preserves the serialized history used in story links", () => {
  const story = chain(2);
  story.nodes[1].data = { step: 2 };
  const [path] = enumerateStoryPaths(story);
  const resolved = resolveStoryPath(story, { autoAdvanceLinearNodes: true });
  expect(serializeStorySnapshot(path.snapshot)).toEqual(
    serializeStorySnapshot({ ...path.snapshot, history: resolved.history }),
  );
});

test("reducers that edit their state argument do not rewrite history or the input snapshot", () => {
  type Coins = { coins: number };
  const story: StoryDocument<StoryNodeData, Coins> = {
    id: "coins",
    title: "Coins",
    openingNodeId: "start",
    initialState: { coins: 0 },
    nodes: [
      {
        id: "start",
        title: "Start",
        choices: [
          { id: "earn", label: "Earn", target: "shop" },
          { id: "leave", label: "Leave", target: "exit" },
        ],
      },
      { id: "shop", title: "Shop" },
      { id: "exit", title: "Exit" },
    ],
  };
  const hooks = {
    applyChoice: ({ state }: { state: Coins }) => {
      state.coins += 1;
      return state;
    },
  };

  const opening = resolveStoryPath(story, { hooks });
  const first = resolveStoryPath(story, { hooks, snapshot: opening.snapshot, choose: "earn" });
  const second = resolveStoryPath(story, { hooks, snapshot: opening.snapshot, choose: "earn" });

  expect(opening.snapshot.state).toEqual({ coins: 0 });
  expect(first.state).toEqual({ coins: 1 });
  expect(second.state).toEqual({ coins: 1 });
  expect(
    resolveStoryPath(story, { hooks, routeChoiceIds: ["earn"] }).history.map(({ state }) => state),
  ).toEqual([{ coins: 0 }, { coins: 1 }]);
  expect(enumerateStoryPaths(story, { hooks }).map(({ state }) => state)).toEqual([
    { coins: 1 },
    { coins: 1 },
  ]);
});
