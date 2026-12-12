# dsh-wardrobe · DSH 衣柜插件

[DeepSeek Harness](https://github.com/) 插件：家庭衣物清单，一家三口场景。设计原则是**简单**——知道家里有哪些衣物、能看图、能按天气要穿搭建议。

## 功能

- **拍照录入**：微信（dsh-channel-wechat）或任意 DSH 会话里发衣物照片，模型识图判断类型/颜色/归属人后调用 `wardrobe_add` 录入；照片参数留空时插件自动取「刚发的这张图」，从机制上避免误用历史附件
- **照片面板**：Web 侧边栏「衣柜」，照片网格浏览 + 点击看大图 + 按 人/类型/季节 筛选（面板只读，删改在对话里完成）
- **穿搭推荐**：对话里说「这周穿什么」，模型组合 `wardrobe_weather`（Open-Meteo 一周预报）与 `wardrobe_list` 生成每日搭配
- **防错设计**：照片写入走 temp+rename+644 权限（附件库只读权限不会传染）；照片内容指纹（sha256）检测同一张图被录到多件衣物并告警

## 安装

```bash
git clone https://github.com/allmonday/dsh-wardrobe.git
```

然后在 DSH 里 **Plugins → Add plugin** 指向克隆出的目录（或用 `plugin_manager` 的 `install_bundle` 传入该目录的绝对路径）。

## 配置

在 Plugin Manager 的 wardrobe 行点 **Configure**：

| 字段 | 说明 | 默认 |
|---|---|---|
| `members` | 家庭成员列表，用于工具提示与面板筛选 | `["爸爸", "妈妈", "孩子"]` |

接受数组或逗号分隔字符串。条目不校验归属人，写什么都能录。

## 工具一览

| 工具 | 用途 |
|---|---|
| `wardrobe_add` | 录入一件（member / type / color / season / name / note / photo） |
| `wardrobe_list` | 按 人 / 类型 / 季节 / 关键词 查询 |
| `wardrobe_update` | 修改字段（传 id） |
| `wardrobe_delete` | 删除（传 id） |
| `wardrobe_weather` | 未来 7 天天气预报（Open-Meteo，免 key） |

## 数据与隐私

- 清单与照片全部留在本机：`~/.dsh/wardrobe/`（`wardrobe.json` + `photos/`）
- 唯一外部请求是天气查询（Open-Meteo 匿名 API），无遥测、无上传
- 仓库代码不含任何真实个人信息；`members` 在你本机的行配置里设置

## 局限

- 面板只读（v1 设计取舍）
- 天气坐标固定上海（`weather.js` 顶部常量），其他城市改坐标即可
- 无换季/淘汰/洗涤状态管理

## License

[MIT](LICENSE)
