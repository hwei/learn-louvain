import { type Edge, assertNonNullable, runLouvain } from './lib/louvain'

function edge(nodeId0: string, nodeId1: string, weight = 1) {
  return {
    nodeId0,
    nodeId1,
    weight,
  } as const
}

function invokeLouvain(...edges: ReturnType<typeof edge>[]) {
  const ids = new Set<string>()
  for (const edge of edges) {
    ids.add(edge.nodeId0)
    ids.add(edge.nodeId1)
  }
  const idToIdx = new Map(
    Array.from(ids)
      .sort()
      .map((id, idx) => [id, idx])
  )
  const edges1 = edges.map((edgeData) => {
    const { nodeId0, nodeId1, weight } = edgeData
    const nodeIdxArray = [nodeId0, nodeId1]
      .map((nodeId) => assertNonNullable(idToIdx.get(nodeId)))
      .sort()
    const edge: Edge = {
      nodeIdx0: nodeIdxArray[0],
      nodeIdx1: nodeIdxArray[1],
      weight,
    }
    return edge
  })

  return runLouvain(idToIdx.keys(), edges1)
}

export default function Root() {
  const result = invokeLouvain(
    edge('A', 'B'),
    edge('B', 'C'),
    edge('A', 'C'),
    edge('D', 'E'),
    edge('E', 'F'),
    edge('D', 'F'),
    edge('C', 'D', 0.2) // 两个小圈子之间的弱连接
  )
  // eslint-disable-next-line no-console
  console.log(result)

  return 'good'
}
