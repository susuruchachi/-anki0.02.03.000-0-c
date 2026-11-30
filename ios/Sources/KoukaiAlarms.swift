// ★【0.04.76】航海日誌のアラーム（タスクの期限・予定の前）
// 航海日誌のページ（app-bridge.js の koukaiSetAlarms）が KoukaiApp.setAlarms(JSON) で、これから鳴らすものの一覧
// [{ id, at: ミリ秒, title, body, kind: 'event'（予定）か無し（タスク）, date: 'YYYY-MM-DD'（予定の日）}] をくれる。
// Android アプリと同じように、その時刻の通知（音つき）を先に入れておく（アプリを閉じていても届く）。一覧が変わるたびに入れ直す。
//  ・KoukaiNotifier（ランチャーの「予定の前」などの通知。id は koukai.…）とは別の id（kalarm.…）にして、おたがいに消さない
//  ・iOS は、入れておける通知が全部で64まで。ほかの通知の分を残して、近い順に40まで
// 押すと、予定はその日、タスクはタスクの画面を開く

import Foundation
import UserNotifications

@MainActor
final class KoukaiAlarms {
    static let shared = KoukaiAlarms()
    static let prefix = "kalarm."
    static let maxCount = 40
    private var lastJSON = ""

    func apply(json: String) async {
        lastJSON = json
        guard let d = json.data(using: .utf8), let arr = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] else { return }
        let now = Date()
        struct Item { let id: String; let at: Date; let title: String; let body: String; let open: String }
        var items: [Item] = []
        var seen = Set<String>()
        for a in arr {
            guard let id = a["id"] as? String, !id.isEmpty, let ms = (a["at"] as? NSNumber)?.doubleValue else { continue }
            let at = Date(timeIntervalSince1970: ms / 1000)
            if at <= now.addingTimeInterval(2) { continue }
            let nid = Self.prefix + id + "@" + String(Int64(ms))
            if !seen.insert(nid).inserted { continue }
            let isEvent = (a["kind"] as? String) == "event"
            let day = (a["date"] as? String) ?? ""
            let open = isEvent && day.count == 10 ? "susuruanki://open?app=koukai&view=day&date=\(day)" : "susuruanki://open?app=koukai&view=tasks"
            items.append(Item(id: nid, at: at, title: (a["title"] as? String) ?? "🔔 航海日誌", body: (a["body"] as? String) ?? "", open: open))
        }
        items.sort { $0.at < $1.at }
        if items.count > Self.maxCount { items = Array(items.prefix(Self.maxCount)) }

        let c = UNUserNotificationCenter.current()
        let want = Set(items.map(\.id))
        let have = await c.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
        let old = have.filter { !want.contains($0) }
        if !old.isEmpty { c.removePendingNotificationRequests(withIdentifiers: old) }
        guard !items.isEmpty else { return }
        let st = await c.notificationSettings().authorizationStatus
        guard [.authorized, .provisional, .ephemeral].contains(st) else { return }
        let haveSet = Set(have)
        let cal = Calendar.current
        for it in items where !haveSet.contains(it.id) { // 同じ id（同じ予定・同じ時刻）は入れたまま
            let ct = UNMutableNotificationContent()
            ct.title = it.title
            ct.body = it.body
            ct.sound = .default
            ct.threadIdentifier = "koukai-alarm"
            ct.userInfo = ["open": it.open]
            let comps = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: it.at)
            try? await c.add(UNNotificationRequest(identifier: it.id, content: ct, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)))
        }
    }

    // アラームを付けたとき（ページの koukaiAskNotifPermission）：通知の許可を聞いて、許されたら入れ直す
    func requestAuth() async {
        let c = UNUserNotificationCenter.current()
        if await c.notificationSettings().authorizationStatus == .notDetermined {
            _ = try? await c.requestAuthorization(options: [.alert, .sound, .badge])
        }
        if !lastJSON.isEmpty { await apply(json: lastJSON) }
    }
}
