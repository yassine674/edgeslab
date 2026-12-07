"""Génère edgeslab/donnees/oui.tsv : préfixe MAC (6 hexa) -> famille de fabricant, pour le radar.
Source : base IEEE (paquet Debian ieee-data, /usr/share/ieee-data/oui.csv). On ne garde que les familles utiles au
classement des appareils (edges, ordinateurs, téléphones, réseau, objets connectés), pas les 35 000 entrées.
Usage : python scripts/generer_oui.py [chemin/oui.csv]"""
import csv
import re
import sys
from pathlib import Path

# mot du nom IEEE (en majuscules) -> (famille affichée)
FAMILLES = [
    ("RASPBERRY PI", "Raspberry Pi"), ("NVIDIA", "NVIDIA"), ("APPLE", "Apple"), ("SAMSUNG", "Samsung"),
    ("XIAOMI", "Xiaomi"), ("ONEPLUS", "OnePlus"), ("GUANGDONG OPPO", "OPPO"), ("VIVO MOBILE", "vivo"), ("REALME", "realme"),
    ("HUAWEI", "Huawei"), ("HONOR", "Honor"), ("GOOGLE", "Google"), ("MOTOROLA", "Motorola"), ("NOKIA", "Nokia"),
    ("INTEL CORPORATE", "Intel"), ("DELL", "Dell"), ("HEWLETT", "HP"), ("HP INC", "HP"), ("LENOVO", "Lenovo"),
    ("ASUSTEK", "ASUS"), ("ACER", "Acer"), ("MICROSOFT", "Microsoft"), ("MICRO-STAR", "MSI"), ("GIGA-BYTE", "Gigabyte"),
    ("TP-LINK", "TP-Link"), ("NETGEAR", "Netgear"), ("CISCO", "Cisco"), ("UBIQUITI", "Ubiquiti"), ("ZYXEL", "Zyxel"),
    ("D-LINK", "D-Link"), ("MIKROTIK", "MikroTik"), ("SAGEMCOM", "Sagemcom"), ("TECHNICOLOR", "Technicolor"),
    ("ZTE", "ZTE"), ("LINKSYS", "Linksys"), ("AVM", "AVM"), ("ARRIS", "Arris"), ("ASKEY", "Askey"),
    ("ESPRESSIF", "Espressif"), ("TUYA", "Tuya"), ("SHELLY", "Shelly"), ("ALLTERCO", "Shelly"), ("SONOFF", "Sonoff"),
    ("ITEAD", "Sonoff"), ("AMAZON", "Amazon"), ("SONY", "Sony"), ("LG ELECTRONICS", "LG"), ("TCL", "TCL"), ("ROKU", "Roku"),
    ("SYNOLOGY", "Synology"), ("QNAP", "QNAP"), ("SUPERMICRO", "Supermicro"), ("VMWARE", "VMware"), ("PCS SYSTEMTECHNIK", "VirtualBox"),
    ("HIKVISION", "Hikvision"), ("DAHUA", "Dahua"), ("CANON", "Canon"), ("BROTHER", "Brother"), ("EPSON", "Epson"),
    ("REALTEK", "Realtek"), ("LITE-ON", "Lite-On"), ("AZUREWAVE", "AzureWave"), ("LIBRE", "Libre"), ("HARDKERNEL", "Hardkernel"),
    ("SHENZHEN XUNLONG", "Orange Pi"), ("PINE64", "Pine64"), ("FRIENDLYELEC", "FriendlyElec"),
]


def main():
    source = Path(sys.argv[1] if len(sys.argv) > 1 else "/usr/share/ieee-data/oui.csv")
    sortie = Path(__file__).resolve().parent.parent / "edgeslab" / "donnees" / "oui.tsv"
    lignes = []
    with source.open(newline="", encoding="utf-8", errors="replace") as f:
        for r in csv.DictReader(f):
            nom = r["Organization Name"].upper()
            for mot, famille in FAMILLES:
                if re.search(rf"\b{re.escape(mot)}\b", nom):
                    lignes.append(f"{r['Assignment'].lower()}\t{famille}")
                    break
    lignes.sort()
    sortie.write_text("\n".join(lignes) + "\n")
    print(f"{len(lignes)} préfixes -> {sortie}")


if __name__ == "__main__":
    main()
