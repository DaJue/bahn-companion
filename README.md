# 轨途 · BahnCompanion

轨途是一款面向德国铁路乘客的独立 Android 和 iPhone 行程助手。把 DB Navigator 的行程导入后，可以在同一个地方查看经停车站、延误、站台变更和换乘站平面图，也可以按车次单独查询列车。

## 可以做什么

- **导入 DB 行程**。粘贴 DB Navigator 的分享链接，或导入 `.ics` 日历文件。Android 支持从系统分享菜单导入。
- **按车次查询**。输入车次及德国当地运行日期，查看经停车站、计划与预计时间、站台和取消信息。
- **查看车辆周转**。数据源有记录时，可展开同一列车的前序和后续车次及其路线。
- **看车辆与延误**。使用免费 Bahnhoftafel 开发者密钥查询长途列车的编组、车组编号和机车类型，也可查看过去 7 天、30 天的逐日到站延误及平均值。
- **打开车站平面图**。在行程里点车站，查看 DB Info 提供的官方 PDF 或车站地图。
- **管理已保存行程**。同时保存多条行程，逐条删除，或确认后清空列表。开启系统通知后，行程临近时可收到延误、站台变更、取消和时刻调整的提醒。

## 数据与通知

列车数据来自 Bahnhoftafel、DB RIS::Journeys 和 DELFI / gtfs.de，车站平面图来自 DB Info。实时信息和车辆周转取决于上游数据覆盖。DB 分享链接失效时，可以换用日历文件导入。

在「数据源设置」填入你自己的 Bahnhoftafel API 密钥即可使用「车辆与延误」。平均值按各运行日有数据的终点到达计算，提前按 0 分钟处理，取消或缺少到达数据的样本不计入平均值。 [Bahnhoftafel 开发者网站](https://developer.bahnhoftafel.de/) · [列车数据来源](https://developer.bahnhoftafel.de/docs/datenquellen.html)

目前部分 ICE 4 能按车组编号显示投运日期和已投运年数。其他列车有可靠来源时显示车型首投年份。投运日期表由德语维基百科的贡献者整理，本项目仅提取车组编号和日期并转为 JSON，表格数据采用 CC BY-SA 4.0。 [原始资料与修订历史](https://de.wikipedia.org/w/index.php?oldid=272575976) · [数据文件](server/ice4-commissioned.json) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)

行程和数据源设置保存在本机。查询时，应用会把必要的车次、日期、车站或分享链接提交给对应的数据服务。通知由手机在后台检查后发出，送达时间取决于系统调度和网络。轨途是独立项目，与 Deutsche Bahn 无隶属关系。

## 从源码构建

需要 Node.js 24 和 pnpm 11。先安装依赖。

```bash
pnpm install --frozen-lockfile
```

### Android

设备最低支持 Android 7（API 24）。构建需要 JDK 21 和 Android SDK 36。

```bash
pnpm sync:android
cd android
./gradlew assembleDebug
```

Windows 上将最后一条命令换成 `gradlew.bat assembleDebug`。调试 APK 位于 `android/app/build/outputs/apk/debug/`。

### iPhone

设备最低支持 iOS 16.4。本地构建需要 macOS 和 Xcode 26 或更新版本。

```bash
bash scripts/package-ios.sh unsigned
```

生成的 IPA 在 `release/`，安装前需用侧载工具签名。也可以运行 `pnpm sync:ios`，在 Xcode 打开 `ios/App/App.xcodeproj`，选用自己的签名团队并连接 iPhone 运行。仓库中的 GitHub Actions 也会生成未签名的 IPA。 [查看 iPhone 构建](https://github.com/DaJue/bahn-companion/actions/workflows/ios-ipa.yml)

仅开发应用界面时，可用 `pnpm dev` 启动本地预览。

## 反馈与许可

可以在 Issues 报告问题。车次和运行日期有助于复现，发布前请移除订票编号、私人分享链接和 API 密钥。

项目原创代码采用 [MIT 许可证](LICENSE)。Capacitor 模板和 Gradle Wrapper 保留各自的许可证。 [第三方许可](licenses/)
