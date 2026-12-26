import runtimeRender from '../utils/runtimeRender.js'

// 每个分区前两条同时出现在速查页。完整分区由右上角指令打开。
const sections = [
  {
    title: '人格与技能', command: '人格', aliases: ['身份'],
    entries: [
      ['#人格 良秀 3灯', '按罪人、灯级检索'],
      ['#人格对比 10101 10102', '对比两个 ID，完整名称用逗号隔开'],
      ['#人格 兔希', '支持昵称、名称片段和数字 ID'],
      ['#人格 良秀 3', '按罪人和赛季查找'],
      ['#图鉴 瓦夜', '也可输入罪人名、灯级或赛季'],
      ['#罪人 良秀', '查看人格和 E.G.O 总览'],
      ['#人格排行 速度', '可换血量或威力，末尾可加第2页'],
      ['#人格筛选 破裂 000', '按关键词和稀有度筛选'],
      ['#技能 破裂', '检索技能及被动，按人格合并'],
      ['#技能计算 10101', '估算基础威力范围'],
      ['#人格收藏 10101', '不带 ID 查看，#取消收藏 10101 移除'],
      ['#随机人格', '随机展示一张人格卡']
    ]
  },
  {
    title: 'E.G.O', command: 'EGO', aliases: ['ego'],
    entries: [
      ['#EGO对比 20101 20201', '比较两件 E.G.O 的费用与技能'],
      ['#EGO筛选 浮士德 HE 烧伤', '组合罪人、等级和效果'],
      ['#ego 狐雨', '按名称、片段或 ID 查询'],
      ['#ego 良秀 WAW', '列出该罪人对应等级的 E.G.O'],
      ['#ego图鉴', '等级概览，可附罪人名或等级'],
      ['#EGO筛选 费用:嫉妒2', '按罪孽资源消耗查询'],
      ['#EGO筛选 觉醒:充能 侵蚀:束缚', '可指定技能类型，末尾可加第2页'],
      ['#随机ego', '随机展示一张 E.G.O 卡']
    ]
  },
  {
    title: '敌人及抗性', command: '敌人',
    entries: [
      ['#敌人 黑檀', '按名称片段或 ID 查敌方技能'],
      ['#弱点 8001', '查看承伤倍率和推荐攻击类型'],
      ['#敌人 类型', '查看类型统计'],
      ['#敌图鉴 异常体', '可换部位、人类或头目'],
      ['#弱点 打击 第2页', '反查弱点，也可查斩击、突刺'],
      ['#抗性 李箱', '速查人格或敌人的物理抗性'],
      ['#状态 破裂', '查询状态机制']
    ]
  },
  {
    title: '镜牢与饰品', command: '饰品',
    entries: [
      ['#饰品对比 9701 9702', '并排查看等级与效果'],
      ['#饰品筛选 烧伤 3级', '按文本和等级组合检索'],
      ['#饰品 9701', '按名称或 ID 查详情'],
      ['#饰品列表 1', '查看指定级别，不带数字看概览'],
      ['#饰品 烧伤', '列出同流派饰品'],
      ['#流派 烧伤', '查看流派搭配建议'],
      ['#镜牢推荐 烧伤', '推荐人格、E.G.O 和饰品'],
      ['#事件 随机', '随机探索事件，或按名称查询']
    ]
  },
  {
    title: '配队与资源', command: '配队',
    entries: [
      ['#配队 破裂', '查看推荐阵容与罪孽收支'],
      ['#保存配队 一队 10101 10201', '保存 1–6 位不同罪人，同名覆盖'],
      ['#我的配队', '查看个人队伍列表'],
      ['#查看配队 一队', '查看自定义队伍与初始 E.G.O'],
      ['#删除配队 一队', '移除已保存的队伍'],
      ['#罪孽资源 10101 10201 ego 20101', '指定人格与 E.G.O 计算收支']
    ]
  },
  {
    title: '画廊、抽卡与维护', command: '工具',
    entries: [
      ['#画廊 良秀', '按罪人浏览立绘，或试试 #画廊 随机'],
      ['#抽卡 十连', '模拟十连，#抽卡 为单抽'],
      ['#抽卡预算 13000 5 2 30', '估算可抽次数'],
      ['#图鉴状态', '统计、数据版本和数据龄'],
      ['#limbus自检', '检查图鉴数据与立绘缓存'],
      ['#limbus新增', '上次数据重建后的新增条目'],
      ['#limbus版本', '查看插件版本'],
      ['#limbus更新记录', '查看变更日志'],
      ['#limbus更新数据', '仅主人可用，重建数据'],
      ['#limbus更新', '仅主人可用，联网需显式配置']
    ]
  }
]

const prefix = '(?:边狱|巴士|limbus|Limbus|084)'
const byName = new Map(sections.flatMap(section =>
  [section.command, ...(section.aliases || [])].map(name => [name.toLowerCase(), section])
))

export class LimbusHelp extends plugin {
  constructor() {
    super({
      name: '[limbus-plugin]帮助',
      dsc: '边狱插件帮助',
      event: 'message',
      priority: 490,
      rule: [
        { reg: '^#' + prefix + '?帮助$|^#' + prefix + '$', fnc: 'help' },
        { reg: '^#' + prefix + '?(?:' + [...byName.keys(), 'EGO'].join('|') + ')帮助$', fnc: 'category' }
      ]
    })
  }

  async category() {
    const name = this.e.msg.replace(new RegExp('^#' + prefix + '?', 'i'), '').slice(0, -2)
    const section = byName.get(name.toLowerCase())
    return section ? this.renderHelp(section) : false
  }

  async help() { return this.renderHelp() }

  async renderHelp(section) {
    const groups = section ? [section] : sections.map(s => ({ ...s, entries: s.entries.slice(0, 2) }))
    return runtimeRender(this.e, 'help/index', {
      overview: !section,
      title: section?.title || '边狱巴士 · 指令速查',
      groups
    }, { scale: 1.5 })
  }
}
