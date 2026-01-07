interface GraphNode {
  /** 节点当前所属社区 index */
  community: number
  /** 节点的总度数（所有连接边的权重和） */
  degree: number
  /** 所有邻居节点。Key 是节点 index，value 是边的权重。 **/
  neighbors: Map<number, number>
  /** 节点的原始 ID，用于网络聚合后追踪节点来源 */
  originalNodes: string[]
}

export interface Edge {
  /** 节点0 的 index */
  nodeIdx0: number
  /** 节点 1 的 index。必须不小于节点 0 的 index */
  nodeIdx1: number
  weight: number
}

interface Community {
  /** 社区中所有节点的 index 集合 */
  nodes: Set<number>
  /** 社区中所有节点的度数和 */
  totalDegree: number
}

class Graph {
  /** 图中所有节点 */
  private readonly nodes: GraphNode[]
  /**
   * 这个数据不是给 optimize_communities 用的，而是专门用于 rebuild_graph。
   */
  private readonly edges: Edge[]
  /** 图中所有社区 */
  private readonly communities: Community[]

  private readonly totalWeight: number

  get activeCommunityCount() {
    return this.communities.filter((comm) => comm.nodes.size > 0).length
  }

  get nodeCount() {
    return this.nodes.length
  }

  /**
   * 构造函数
   * @param nodes 每个元素代表一个节点，元素的内容代表它所映射的所有原始节点 ID
   * @param edges 和 Graph 中的 edges 定义一样
   */
  constructor(nodes: Iterable<string[]>, edges: Iterable<Edge>) {
    this.nodes = Array.from(
      nodes,
      (originalNodes, nodeIdx) =>
        ({
          community: nodeIdx,
          degree: 0,
          neighbors: new Map(),
          originalNodes,
        } satisfies GraphNode)
    )
    const nodes1 = this.nodes
    // 自环权重也需要添加到 edges 中，以便在 rebuild_graph 时能够传递给下一层作为新节点的自环
    this.edges = [...edges]
    let totalWeight = 0
    for (const { nodeIdx0, nodeIdx1, weight } of this.edges) {
      // 总权重 m 的计算：所有边权之和（包含自环）
      totalWeight += weight
      if (nodeIdx0 === nodeIdx1) {
        const node = nodes1[nodeIdx0]
        // 自环贡献双倍度数
        node.degree += 2 * weight
        // 但是不添加 neighbors，因为自环不影响社区划分的计算
        continue
      } else {
        const node0 = nodes1[nodeIdx0]
        const node1 = nodes1[nodeIdx1]
        node0.degree += weight
        node1.degree += weight
        node0.neighbors.set(nodeIdx1, (node0.neighbors.get(nodeIdx1) ?? 0) + weight)
        node1.neighbors.set(nodeIdx0, (node1.neighbors.get(nodeIdx0) ?? 0) + weight)
      }
    }
    this.totalWeight = totalWeight
    // 节点的默认社区的 ID 是它自己的节点 ID
    this.communities = nodes1.map(
      (node, nodeIdx) =>
        ({
          nodes: new Set([nodeIdx]),
          totalDegree: node.degree,
        } satisfies Community)
    )
  }

  moveCommunity(nodeIdx: number, newCommunityIdx: number) {
    const node = this.nodes[nodeIdx]
    if (node.community === newCommunityIdx) {
      return
    }
    const oldCommunity = this.communities[node.community]
    oldCommunity.nodes.delete(nodeIdx)
    oldCommunity.totalDegree -= node.degree

    node.community = newCommunityIdx
    const newCommunity = this.communities[newCommunityIdx]
    newCommunity.nodes.add(nodeIdx)
    newCommunity.totalDegree += node.degree
  }

  optimizeCommunities(random: SeededRandom) {
    const m = this.totalWeight
    if (m === 0) {
      return false
    }
    const inv2m2 = 1 / (2 * m * m)
    let modifiedAny = false

    while (true) {
      let modifiedRound = false
      const nodeIndices = Array.from({ length: this.nodes.length }, (_, i) => i)
      random.shuffle(nodeIndices)

      for (const nodeIdx of nodeIndices) {
        const node = this.nodes[nodeIdx]
        const orignalCommIdx = node.community
        const kI = node.degree
        // 通过一个循环，计算出当前节点搬到附近所有社区的 k_i_in
        const kIInByComm = new Map<number, number>()
        for (const [neighborIdx, weight] of node.neighbors) {
          const neighborCommIdx = this.nodes[neighborIdx].community
          // 如果邻居节点和自己在同一个社区，并且我们没有先移除自己，
          // 那么 neighbor_community_id 就是 original_community。
          // 这会导致 k_i_in 包含了当前社区的连接，这是符合预期的。
          kIInByComm.set(neighborCommIdx, (kIInByComm.get(neighborCommIdx) ?? 0) + weight)
        }
        // 我们需要找到这会让模块度增加最大的目标社区
        // 默认情况：如果不移动（留在原社区），我们需要计算相应的 delta_q 用于比较
        // 但为了逻辑统一，我们可以认为 baseline 是 "成为孤立节点"。
        // 我们比较 "放入原社区" vs "放入其他社区" 的增益。
        let bestCommIdx = orignalCommIdx
        let bestDeltaQ = Number.NEGATIVE_INFINITY

        // 必须显式检查原社区，因为 k_i_in_by_comm 可能不包含原社区（如果没有邻居在原社区）
        const neighborCommIdxSet = new Set(kIInByComm.keys())
        neighborCommIdxSet.add(orignalCommIdx)
        for (const neighborCommIdx of neighborCommIdxSet) {
          const kIIn = kIInByComm.get(neighborCommIdx) ?? 0
          let sumTot = this.communities[neighborCommIdx].totalDegree
          // 关键修正：如果计算的是原社区，sum_tot 需要减去节点自身的度数，
          // 因为公式推导是基于“将节点从孤立状态移入该社区”带来的增量。
          // 而原社区当前的 total_degree 已经包含了该节点。
          if (neighborCommIdx === orignalCommIdx) {
            sumTot -= kI
          }
          const deltaQ = kIIn / m - kI * sumTot * inv2m2
          if (deltaQ > bestDeltaQ) {
            bestDeltaQ = deltaQ
            bestCommIdx = neighborCommIdx
          }
        }

        // 如果最佳社区不是当前社区，则移动
        if (bestCommIdx !== orignalCommIdx) {
          this.moveCommunity(nodeIdx, bestCommIdx)
          modifiedRound = true
          modifiedAny = true
        }
      }
      if (!modifiedRound) {
        break
      }
    }

    return modifiedAny
  }

  rebuildGraph() {
    // 过滤掉空的社区
    const commIdxToNewNodeIdx = new Map<number, number>()
    for (let commIdx = 0; commIdx < this.communities.length; commIdx++) {
      if (this.communities[commIdx].nodes.size <= 0) {
        continue
      }
      commIdxToNewNodeIdx.set(commIdx, commIdxToNewNodeIdx.size)
    }
    // 构建新图的边数据，包括自环
    // key 是 `${newNodeIdx0}|${newNodeIdx1}`，value 是 weight
    const newEdgesMap = new Map<string, number>()
    for (const { nodeIdx0, nodeIdx1, weight } of this.edges) {
      const commIdx0 = this.nodes[nodeIdx0].community
      const commIdx1 = this.nodes[nodeIdx1].community
      const edgeKey = [commIdx0, commIdx1].sort().join('|')
      newEdgesMap.set(edgeKey, (newEdgesMap.get(edgeKey) ?? 0) + weight)
    }
    const edges = Array.from(newEdgesMap.entries(), ([edgeKey, weight]) => {
      const [nodeIdx0, nodeIdx1] = edgeKey
        .split('|')
        .map(Number)
        .map((commIdx) => assertNonNullable(commIdxToNewNodeIdx.get(commIdx)))
        .sort((a, b) => a - b)
      return {
        nodeIdx0,
        nodeIdx1,
        weight,
      } satisfies Edge
    })

    // 设置新图中节点对应的 orignalNodeIds
    const orignalNodeIdsArray = Array.from(commIdxToNewNodeIdx.keys(), (commIdx) => {
      const comm = this.communities[commIdx]
      const orignalNodeIds = new Array<string>()
      for (const memberNodeIdx of comm.nodes) {
        const memberNode = this.nodes[memberNodeIdx]
        orignalNodeIds.push(...memberNode.originalNodes)
      }
      return orignalNodeIds
    })

    return new Graph(orignalNodeIdsArray, edges)
  }

  getResult() {
    const result = new Array<Array<string>>()
    for (const comm of this.communities) {
      if (comm.nodes.size === 0) {
        continue
      }
      const orignalNodeIds = new Array<string>()
      for (const memberNodeIdx of comm.nodes) {
        const memberNode = this.nodes[memberNodeIdx]
        orignalNodeIds.push(...memberNode.originalNodes)
      }
      result.push(orignalNodeIds)
    }
    return result
  }
}

export function assertNonNullable<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error('Value cannot be null or undefined')
  }
  return value
}

class SeededRandom {
  private state: number
  constructor(seed: number) {
    this.state = seed
  }

  /** Mulberry32 */
  next(): number {
    let t = (this.state += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  shuffle<T>(array: T[]) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      // Swap
      const temp = array[i]
      array[i] = array[j]
      array[j] = temp
    }
  }
}

export function runLouvain(nodes: Iterable<string>, edges: Iterable<Edge>, seed = 42) {
  const random = new SeededRandom(seed)
  let currentGraph = new Graph(
    Array.from(nodes, (id) => [id]),
    edges
  )
  while (true) {
    const modified = currentGraph.optimizeCommunities(random)
    // eslint-disable-next-line no-console
    console.log(
      `当前层级节点数：${currentGraph.nodeCount}，划分社区数：${currentGraph.activeCommunityCount}`
    )
    if (!modified) {
      return currentGraph.getResult()
    }
    currentGraph = currentGraph.rebuildGraph()
  }
}
