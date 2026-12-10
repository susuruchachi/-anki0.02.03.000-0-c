#!/usr/bin/env python3
# ★【0.04.80】SideStore のソース（sidestore.json）を作る
# SideStore の「Sources」にこのファイルの URL を足しておくと、新しい .ipa が出たときに SideStore に「更新」が出て、ボタン1つで入れ替えられる
# 版・ビルド番号・権限は、置いてある .ipa の中（Info.plist）から読む（version-info.js の IOS_APP_VERSION は見ない：ずれていると SideStore が入れてくれないので）
# ios-ipa.yml が .ipa を公開するたびに動かす。手で動かすとき：python3 tools/make-sidestore-source.py apk/susuruanki-ios.ipa > sidestore.json
import datetime
import json
import os
import plistlib
import re
import sys
import zipfile

SITE = "https://susuruchachi.github.io/-anki0.02.03.000-0-c/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def app_info(ipa):
    with zipfile.ZipFile(ipa) as z:
        name = next(n for n in z.namelist() if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", n))
        return plistlib.loads(z.read(name))


def entitlements():
    # ldid で書き込んでいる権限（ios/app.entitlements）。SideStore は .ipa の中の権限と比べるので同じものを書く
    with open(os.path.join(ROOT, "ios", "app.entitlements"), "rb") as f:
        return sorted(plistlib.load(f).keys())


def main():
    ipa = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "apk", "susuruanki-ios.ipa")
    info = app_info(ipa)
    version = info["CFBundleShortVersionString"]
    build = str(info.get("CFBundleVersion", version))
    today = os.environ.get("SOURCE_DATE") or datetime.date.today().isoformat()
    privacy = {k: v for k, v in sorted(info.items()) if k.startswith("NS") and k.endswith("UsageDescription")}
    source = {
        "name": "すするアプリ",
        "identifier": "io.github.susuruchachi.source",
        "subtitle": "すするanki・航海日誌・すする帳簿",
        "description": "すするanki・航海日誌・すする帳簿を1つにまとめた iOS アプリ「すするアプリ」の配布元です。",
        "iconURL": SITE + "icons/icon-512.png",
        "website": SITE,
        "tintColor": "#F08A24",
        "apps": [{
            "name": info.get("CFBundleDisplayName", "すするアプリ"),
            "bundleIdentifier": info["CFBundleIdentifier"],
            "developerName": "susuruchachi",
            "subtitle": "すするanki・航海日誌・すする帳簿",
            "localizedDescription": "すするanki・航海日誌・すする帳簿を1つのアプリで使えるランチャーです。アラーム・ウィジェット・アップデートのお知らせが使えます。中身はウェブ版なので、ふだんの更新はアプリを入れ直さなくても届きます。",
            "iconURL": SITE + "icons/icon-512.png",
            "tintColor": "#F08A24",
            "category": "utilities",
            "versions": [{
                "version": version,
                "buildVersion": build,
                "date": today,
                "localizedDescription": f"すするアプリ v{version}。くわしい変更は、すするanki の 📢 お知らせを見てください。",
                # ?v= を付けて、古い .ipa が配られないように（GitHub Pages のキャッシュ）
                "downloadURL": SITE + "apk/susuruanki-ios.ipa?v=" + version,
                "size": os.path.getsize(ipa),
                "minOSVersion": info.get("MinimumOSVersion", "26.0"),
            }],
            "appPermissions": {"entitlements": entitlements(), "privacy": privacy},
        }],
        "news": [],
    }
    json.dump(source, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
