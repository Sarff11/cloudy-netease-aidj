# Cloudy 网易云音乐插件 · P 线第一批

## 交付范围

基于 AkinoKaede v0.1.15 的 TypeScript 插件，沿用单模块打包、WEAPI、EAPI 和离线宿主。参照本机 `wt-plugin` 的 `docs/plugins.md`、`internal/music`、`internal/netease`、`internal/lyrics` 和 `internal/source/neteaselegacy`。核对时 Go 仓库 HEAD 为 `f9ce393`，工作区另有本地文件 ID 实现的变更，插件只处理网络来源。

- 保留 38 个顶层函数。新增 `cloudy` 对象，覆盖 12 组共 54 个方法。清单声明 API 1、最低 Cloudy 2.0.0、六档音质及 secrets。沿用插件版本 0.1.15 和最低 MyGo 0.1.20。
- `src/api.ts` 在解析 JSON 前识别整数及 ID 数组，`src/models.ts` 转换歌曲、节目、用户、歌单、专辑及评论。曲目详情按 400 首分批，用 ID 匹配权限，保留日推理由和原有曲序。云盘权限优先于下架标记，付费下架歌曲不显示试听徽标。
- `src/playback.ts` 按权限、服务拒绝和格式分别处理取址。桌面服务拒绝可改用网页 v1，试听直接拒绝，无损系列格式不支持才尝试极高。歌词支持普通、翻译、音译、YRC 和云盘明文或压缩 KRC。翻译优先按时间匹配，再以唯一歌词的时间差中位数校正。
- `src/extensions.ts` 组织扩展。`src/wiki.ts` 合并两套百科，按曲风、推荐标签、语种及 40–240 BPM 提取特征。`src/activity.ts` 处理动态、播放记录和云盘。`src/ncbl.ts` 使用与 Go 对应的单条播放记录、Zstandard 原始块和加密帧。
- 歌单整表排序与喜欢、增删歌曲串行执行。扩展排序读回最多五次，完整回读确认丢歌时尝试补回并报告排序失败。账号切换会阻止旧队列继续写入。

## 导出映射

适配器列均相对于 `internal/source/neteaselegacy`。客户端列默认指 `internal/netease`，其中 `lyrics.Build` 来自歌词包，`WikiFeatures` 在适配器内。宿主根据清单与导出提供 `Info`、`Can`、`Ext`。标准 `movePlaylistTrack` 使用下标重排，对应同类 Go 排序逻辑，Go Source 没有该同名方法。

| JS 导出                          | Go 适配器                   | 客户端或处理逻辑                                            |
| -------------------------------- | --------------------------- | ----------------------------------------------------------- |
| `signIn`                         | `Source.SignIn`             | QRKey、LoginURL、QRCheck、Account                           |
| `signOut`                        | `Source.SignOut`            | Logout                                                      |
| `account`                        | `Source.Account`            | Account                                                     |
| `search`                         | `Source.Search`             | SearchPage                                                  |
| `suggest`                        | `Source.Suggest`            | SearchSuggest                                               |
| `playlists`                      | `Source.Playlists`          | UserPlaylists                                               |
| `playlist`                       | `Source.Playlist`           | PlaylistDetail                                              |
| `album`                          | `Source.Album`              | AlbumDetail                                                 |
| `artist`                         | `Source.Artist`             | ArtistDetail、ArtistAlbums                                  |
| `liked`                          | `Source.Liked`              | UserPlaylists、PlaylistDetail                               |
| `recent`                         | `Source.Recent`             | RecentPlays                                                 |
| `isLiked`                        | `Source.IsLiked`            | LikedIDs                                                    |
| `like`                           | `Source.Like`               | Like                                                        |
| `likeEpisode`                    | `Source.LikeEpisode`        | LikeProgram                                                 |
| `createPlaylist`                 | `Source.CreatePlaylist`     | CreatePlaylist                                              |
| `renamePlaylist`                 | `Source.RenamePlaylist`     | RenamePlaylist                                              |
| `deletePlaylist`                 | `Source.DeletePlaylist`     | DeletePlaylist                                              |
| `addToPlaylist`                  | `Source.AddToPlaylist`      | AddToPlaylist                                               |
| `removeFromPlaylist`             | `Source.RemoveFromPlaylist` | RemoveFromPlaylist                                          |
| `movePlaylistTrack`              | MyGo 兼容入口               | MovePlaylistSongs                                           |
| `savePlaylist`                   | `Source.SavePlaylist`       | SubscribePlaylist                                           |
| `saveAlbum`                      | `Source.SaveAlbum`          | SubscribeAlbum                                              |
| `followArtist`                   | `Source.FollowArtist`       | FollowArtist                                                |
| `savedAlbums`                    | `Source.SavedAlbums`        | SubscribedAlbums                                            |
| `shows`                          | `Source.Shows`              | SubscribedPodcasts                                          |
| `show`                           | `Source.Show`               | PodcastDetail、PodcastPrograms                              |
| `subscribeShow`                  | `Source.SubscribeShow`      | SubscribePodcast                                            |
| `stations`                       | `Source.Stations`           | 本地构造                                                    |
| `stationNext`                    | `Source.StationNext`        | PersonalFM                                                  |
| `comments`                       | `Source.Comments`           | ThreadComments                                              |
| `likeComment`                    | `Source.LikeComment`        | LikeComment                                                 |
| `postComment`                    | `Source.PostComment`        | AddComment                                                  |
| `lyrics`                         | `Source.Lyrics`             | LyricsWithRoman、lyrics.Build                               |
| `played`                         | `Source.Played`             | 空操作                                                      |
| `stream`                         | `Source.Stream`             | SongURLContext                                              |
| `home`                           | MyGo 兼容入口               | DailySongs、RecommendedPlaylists、Charts、FeaturedPlaylists |
| `browse`                         | MyGo 兼容入口               | 按路由调用对应目录接口                                      |
| `setSetting`                     | MyGo 兼容入口               | 插件设置校验                                                |
| `cloudy.membership.importCookie` | `Source.ImportCookie`       | ImportCookie                                                |
| `cloudy.membership.memberships`  | `Source.Memberships`        | Memberships                                                 |
| `cloudy.discover.daily`          | `discover.Daily`            | DailySongs                                                  |
| `cloudy.discover.dislike`        | `discover.Dislike`          | DailyDislike                                                |
| `cloudy.discover.historyDates`   | `discover.HistoryDates`     | HistoryRecommendDates                                       |
| `cloudy.discover.historyDaily`   | `discover.HistoryDaily`     | HistoryRecommendSongs                                       |
| `cloudy.discover.styles`         | `discover.Styles`           | StyleCategories                                             |
| `cloudy.discover.styleDaily`     | `discover.StyleDaily`       | DailyStyleSongs                                             |
| `cloudy.discover.saveStyleTags`  | `discover.SaveStyleTags`    | SaveStyleTags                                               |
| `cloudy.discover.featured`       | `discover.Featured`         | FeaturedPlaylists                                           |
| `cloudy.discover.recommended`    | `discover.Recommended`      | RecommendedPlaylists                                        |
| `cloudy.discover.charts`         | `discover.Charts`           | Charts                                                      |
| `cloudy.discover.category`       | `discover.Category`         | CategoryPlaylists                                           |
| `cloudy.discover.highQuality`    | `discover.HighQuality`      | HighQualityPlaylists                                        |
| `cloudy.discover.suggestions`    | `discover.Suggestions`      | SearchSuggest                                               |
| `cloudy.radio.fm`                | `Source.FM`                 | PersonalFM                                                  |
| `cloudy.radio.trash`             | `Source.Trash`              | FMTrash                                                     |
| `cloudy.radio.heartMode`         | `Source.HeartMode`          | HeartMode                                                   |
| `cloudy.library.userPlaylists`   | `library.UserPlaylists`     | UserPlaylists                                               |
| `cloudy.library.summary`         | `library.Summary`           | PlaylistSummary                                             |
| `cloudy.library.moveTracks`      | `library.MoveTracks`        | MovePlaylistSongs                                           |
| `cloudy.library.likedIds`        | `library.LikedIDs`          | LikedIDs                                                    |
| `cloudy.library.details`         | `library.Details`           | SongDetails                                                 |
| `cloudy.library.artistSongs`     | `library.ArtistSongs`       | ArtistLatestSongs                                           |
| `cloudy.library.artistAlbums`    | `library.ArtistAlbums`      | ArtistAlbums                                                |
| `cloudy.library.followedArtists` | `library.FollowedArtists`   | FollowedArtists                                             |
| `cloudy.threads.comments`        | `threads.Comments`          | ThreadComments                                              |
| `cloudy.threads.post`            | `threads.Post`              | AddComment                                                  |
| `cloudy.threads.delete`          | `threads.Delete`            | DeleteComment                                               |
| `cloudy.threads.like`            | `threads.Like`              | LikeComment                                                 |
| `cloudy.threads.counts`          | `threads.Counts`            | AlbumCounts                                                 |
| `cloudy.songInfo.choruses`       | `Source.Choruses`           | Choruses                                                    |
| `cloudy.songInfo.wiki`           | `Source.Wiki`               | SongWikiOf、WikiFeatures                                    |
| `cloudy.songInfo.tags`           | `Source.Tags`               | SongTags                                                    |
| `cloudy.songInfo.redCount`       | `Source.RedCount`           | SongRedCount                                                |
| `cloudy.songInfo.artistIntro`    | `Source.ArtistIntro`        | ArtistIntro                                                 |
| `cloudy.podcasts.recommended`    | `podcasts.Recommended`      | RecommendedPodcasts                                         |
| `cloudy.podcasts.hot`            | `podcasts.Hot`              | HotPodcasts                                                 |
| `cloudy.podcasts.created`        | `podcasts.Created`          | CreatedPodcasts                                             |
| `cloudy.podcasts.liked`          | `podcasts.Liked`            | ProgramsLiked                                               |
| `cloudy.podcasts.episodes`       | `podcasts.Episodes`         | PodcastDetail、PodcastPrograms                              |
| `cloudy.social.user`             | `Source.User`               | UserDetail                                                  |
| `cloudy.social.events`           | `Source.Events`             | Events                                                      |
| `cloudy.social.ranking`          | `Source.Ranking`            | AllRanking                                                  |
| `cloudy.social.listenTotal`      | `Source.ListenTotal`        | Listened                                                    |
| `cloudy.social.plays`            | `Source.Plays`              | RecentPlays                                                 |
| `cloudy.cloud.list`              | `cloud.List`                | CloudSongs                                                  |
| `cloudy.cloud.delete`            | `cloud.Delete`              | CloudDelete                                                 |
| `cloudy.cloud.lyrics`            | `cloud.Lyrics`              | CloudLyrics、lyrics.Build                                   |
| `cloudy.scrobble.start`          | `Source.Start`              | ScrobbleStart                                               |
| `cloudy.scrobble.end`            | `Source.End`                | ScrobbleEnd                                                 |
| `cloudy.listening.weekMinutes`   | `Source.WeekMinutes`        | WeekMinutes                                                 |
| `cloudy.listening.listens`       | `Source.Listens`            | Listens                                                     |
| `cloudy.download.stream`         | `download.Stream`           | SongURLContext                                              |

## 验证与差异

本地使用 Node 24.15.0、npm 和仓库内的依赖。构建、类型检查、ESLint 和 npm test 通过。166 项插件测试包括每个导出至少一次离线回放，另有 7 项工具测试。NCBL 编码与 Go 测试目录 `testdata/ncbl-node.json` 的样本 a 逐字节相等。测试覆盖未加引号的 64 位 ID、付费及云盘权限、节目双 ID、回退、译文对齐、压缩 KRC、百科优先级、会话清除及歌单并发写入。

[离线用例](tests/fixtures/parity.json) 的期望答案按 Go 结构和客户端逻辑整理，另含 MyGo 兼容入口。92 条样例均通过。尚未使用独立 Go 生成器对同一批响应实跑对拍。脚本与文件格式见 [README](README.md)。以下差异在宿主集成时值得核对。

1. JS 保留部分可选字段的空值，Go 的 `omitempty` 会省略。MyGo 使用的账户 `page`、播客 `publisherPage`、图片 HTTPS 与 CDN 尺寸模板仍保留。播放音质可以被上游插件设置覆盖。对拍会显示非空导航、图片等差异。
2. Go 的原生 `Privilege.ID` 是 int64，JS 按统一 ID 规则保留 `extra.privilege.id` 为字符串。Go 直接反序列化到旧版 `trackExtra` 时需要兼容此类型。超出安全范围的其他长整数也会保留十进制文本。对拍只对权限 ID 做显式类型归一。
3. 上游固定歌单写保护、编辑前读取、账号缓存与可选网页登录仍保留。歌单列表按 ID 去重并限制 25 页。曲目详情串行分批，Go 最多同时请求四批。歌单详情以 trackIds 为序，遇到不一致的内嵌曲目时与 Go 的前缀拼接可能不同。标准下标移动保留 MyGo 的直接更新，扩展移动执行回读。
4. 默认二维码登录保留四分钟超时，Go 由 context 取消。宿主缺少 secrets 时 Cookie 存入明文 storage。密钥环服务按同步字符串接口实现。NCBL 需要运行时提供安全随机数和二进制 fetch，单条上报按单帧编码。离线测试验证编码和模拟接收，真实服务端计入听歌时长的效果仍需核对。
5. 宿主没有提供官方签名材料，当前 ZIP 未签名。清单中的 `claims: netease` 只声明迁移目标。未验证旧会话迁移、真实扫码、试听权限、CDN 解码、下载落盘或两个宿主的实际装载。

## 后续

暂不导出 `cloud.upload`，待宿主提供文件句柄后接入。私信、一起听和听歌识曲保留给后续批次。建议先用 Go 生成器回放共享响应，重点检查超大 ID、歌单顺序、空值与图片字段，然后在 Cloudy 沙盒内验证密钥环和二进制上报，最后走正式签名与迁移测试。
