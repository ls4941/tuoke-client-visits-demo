# 拓客 · 客户拜访系统

拓客是我在外贸实习期间独立开发的个人项目，用于把客户拜访的预约、到访核验、审批和后续跟进串成一个完整流程。本仓库是第 15 版的公开展示，使用模拟员工、客户和地点。

**[打开在线演示](https://ls4941.github.io/tuoke-client-visits-demo/)** · [看路线规划截图](route-demo.png)

![拓客工作台，显示今日拜访、补录审批和跟进待办](workbench.png)

## 我做了什么

- **把拜访规则落到产品里。** 我设计并实现了预约登记、定位打卡、拍照或备注、补录审批和跟进流程。同一条记录在员工、负责人和人资视角下会显示相应的操作。
- **把客户地图接进拜访安排。** 从地图旁的清单选择客户，设置起点和是否返程，即可生成拜访顺序。在线演示可以按直线距离预排，并在高德展示驾车路线。Windows 版本配置高德 Web 服务 Key 后，可按预计驾车耗时排序。
- **把待办和统计放在工作台。** 小拓从模拟记录里查询待打卡、待审批和待跟进。工作台支持切换模拟身份和导出 Excel。

## 两分钟体验

1. 在「工作台」查看模拟员工的拜访与待办。
2. 进入「客户地图」→「载入宁波演示客户」→「规划拜访顺序」，查看四家模拟客户的拜访顺序。
3. 从右上角切换模拟身份，比较员工和负责人的操作入口。

## 源码导览

| 文件 | 用途 |
| --- | --- |
| [app.js](app.js) | 拜访登记、定位打卡、补录、跟进及页面交互 |
| [demo-data.js](demo-data.js) | 模拟员工与客户、拜访校验、审批规则和 Excel 导出 |
| [route-planner.js](route-planner.js) | 多站顺序优化、高德地图和路径展示 |
| [features.js](features.js)、[map-data.js](map-data.js) | 客户点位、待办和离线地图底图 |
| [xiaotuo.js](xiaotuo.js)、[model.go](model.go) | 待办助手界面和 Windows 本地模型调用 |
| [launch_windows.go](launch_windows.go)、[amap.go](amap.go) | Windows 启动器、回环服务及高德耗时接口 |

## 本地运行

项目使用 HTML、CSS、原生 JavaScript 和 Go。用 Python 3 在源码目录启动浏览器演示：

```bash
python -m http.server 8000
```

打开 [http://localhost:8000](http://localhost:8000)。模拟业务记录在页面内运行，刷新后会重新载入示例数据。

要在 Windows 本机构建启动器，可用 Go 1.25 运行：

```powershell
go build -ldflags="-H=windowsgui" -o TuokeDemo.exe amap.go launch_windows.go model.go model_windows.go
.\TuokeDemo.exe
```

小拓本地对话需要在 EXE 同级的 `xiaotuo-model` 目录准备 llama.cpp 的 Windows CPU 运行文件 `llama-cli.exe` 及其依赖，并准备 `qwen2.5-0.5b-instruct-q4_k_m.gguf`。模型和运行文件按上游许可提供。网页演示支持待办问答。高德在线地图需要联网，按驾车耗时优化顺序需要设置环境变量 `TUOKE_AMAP_WEB_KEY`。

离线点位图包含 Natural Earth 公共领域地理数据。
