//! Mapping between Windows time zone names (used by Microsoft Graph) and IANA names.
//!
//! Based on CLDR `windowsZones.xml`; covers the commonly used zones. The first IANA name of
//! each entry is the canonical one returned for the Windows name.

/// `(windows name, IANA names)`
#[rustfmt::skip]
const ZONES: &[(&str, &[&str])] = &[
    ("UTC", &["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Etc/Universal", "Etc/Zulu", "Universal", "Zulu"]),
    // Europe
    ("GMT Standard Time", &["Europe/London", "Europe/Dublin", "Europe/Lisbon", "Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Faroe", "Europe/Guernsey", "Europe/Isle_of_Man", "Europe/Jersey"]),
    ("Greenwich Standard Time", &["Atlantic/Reykjavik", "Africa/Abidjan", "Africa/Accra", "Africa/Bamako", "Africa/Banjul", "Africa/Bissau", "Africa/Conakry", "Africa/Dakar", "Africa/Freetown", "Africa/Lome", "Africa/Monrovia", "Africa/Nouakchott", "Africa/Ouagadougou", "Atlantic/St_Helena"]),
    ("W. Europe Standard Time", &["Europe/Berlin", "Europe/Amsterdam", "Europe/Andorra", "Europe/Busingen", "Europe/Gibraltar", "Europe/Luxembourg", "Europe/Malta", "Europe/Monaco", "Europe/Oslo", "Europe/Rome", "Europe/San_Marino", "Europe/Stockholm", "Europe/Vaduz", "Europe/Vatican", "Europe/Vienna", "Europe/Zurich", "Arctic/Longyearbyen"]),
    ("Romance Standard Time", &["Europe/Paris", "Europe/Brussels", "Europe/Copenhagen", "Europe/Madrid", "Africa/Ceuta"]),
    ("Central Europe Standard Time", &["Europe/Budapest", "Europe/Belgrade", "Europe/Bratislava", "Europe/Ljubljana", "Europe/Podgorica", "Europe/Prague", "Europe/Tirane"]),
    ("Central European Standard Time", &["Europe/Warsaw", "Europe/Sarajevo", "Europe/Skopje", "Europe/Zagreb"]),
    ("GTB Standard Time", &["Europe/Bucharest", "Europe/Athens", "Asia/Nicosia", "Asia/Famagusta", "Europe/Nicosia"]),
    ("FLE Standard Time", &["Europe/Kyiv", "Europe/Kiev", "Europe/Helsinki", "Europe/Mariehamn", "Europe/Riga", "Europe/Sofia", "Europe/Tallinn", "Europe/Vilnius", "Europe/Uzhgorod", "Europe/Zaporozhye"]),
    ("E. Europe Standard Time", &["Europe/Chisinau"]),
    ("Kaliningrad Standard Time", &["Europe/Kaliningrad"]),
    ("Turkey Standard Time", &["Europe/Istanbul", "Asia/Istanbul"]),
    ("Belarus Standard Time", &["Europe/Minsk"]),
    ("Russian Standard Time", &["Europe/Moscow", "Europe/Kirov", "Europe/Simferopol"]),
    ("Volgograd Standard Time", &["Europe/Volgograd"]),
    ("Astrakhan Standard Time", &["Europe/Astrakhan", "Europe/Ulyanovsk"]),
    ("Saratov Standard Time", &["Europe/Saratov"]),
    ("Russia Time Zone 3", &["Europe/Samara"]),
    // Africa / Middle East
    ("Morocco Standard Time", &["Africa/Casablanca", "Africa/El_Aaiun"]),
    ("W. Central Africa Standard Time", &["Africa/Lagos", "Africa/Algiers", "Africa/Bangui", "Africa/Brazzaville", "Africa/Douala", "Africa/Kinshasa", "Africa/Libreville", "Africa/Luanda", "Africa/Malabo", "Africa/Ndjamena", "Africa/Niamey", "Africa/Porto-Novo", "Africa/Tunis"]),
    ("South Africa Standard Time", &["Africa/Johannesburg", "Africa/Blantyre", "Africa/Bujumbura", "Africa/Gaborone", "Africa/Harare", "Africa/Kigali", "Africa/Lubumbashi", "Africa/Lusaka", "Africa/Maputo", "Africa/Maseru", "Africa/Mbabane"]),
    ("Egypt Standard Time", &["Africa/Cairo"]),
    ("Libya Standard Time", &["Africa/Tripoli"]),
    ("Namibia Standard Time", &["Africa/Windhoek"]),
    ("Sudan Standard Time", &["Africa/Khartoum"]),
    ("South Sudan Standard Time", &["Africa/Juba"]),
    ("E. Africa Standard Time", &["Africa/Nairobi", "Africa/Addis_Ababa", "Africa/Asmara", "Africa/Dar_es_Salaam", "Africa/Djibouti", "Africa/Kampala", "Africa/Mogadishu", "Indian/Antananarivo", "Indian/Comoro", "Indian/Mayotte"]),
    ("Israel Standard Time", &["Asia/Jerusalem", "Asia/Tel_Aviv"]),
    ("Jordan Standard Time", &["Asia/Amman"]),
    ("Middle East Standard Time", &["Asia/Beirut"]),
    ("Syria Standard Time", &["Asia/Damascus"]),
    ("West Bank Standard Time", &["Asia/Hebron", "Asia/Gaza"]),
    ("Arabic Standard Time", &["Asia/Baghdad"]),
    ("Arab Standard Time", &["Asia/Riyadh", "Asia/Aden", "Asia/Bahrain", "Asia/Kuwait", "Asia/Qatar"]),
    ("Arabian Standard Time", &["Asia/Dubai", "Asia/Muscat"]),
    ("Iran Standard Time", &["Asia/Tehran"]),
    ("Azerbaijan Standard Time", &["Asia/Baku"]),
    ("Georgian Standard Time", &["Asia/Tbilisi"]),
    ("Caucasus Standard Time", &["Asia/Yerevan"]),
    ("Mauritius Standard Time", &["Indian/Mauritius", "Indian/Mahe", "Indian/Reunion"]),
    // Asia
    ("Afghanistan Standard Time", &["Asia/Kabul"]),
    ("West Asia Standard Time", &["Asia/Tashkent", "Asia/Aqtau", "Asia/Aqtobe", "Asia/Ashgabat", "Asia/Atyrau", "Asia/Dushanbe", "Asia/Oral", "Asia/Samarkand", "Indian/Kerguelen", "Indian/Maldives"]),
    ("Ekaterinburg Standard Time", &["Asia/Yekaterinburg"]),
    ("Pakistan Standard Time", &["Asia/Karachi"]),
    ("Qyzylorda Standard Time", &["Asia/Qyzylorda"]),
    ("India Standard Time", &["Asia/Kolkata", "Asia/Calcutta"]),
    ("Sri Lanka Standard Time", &["Asia/Colombo"]),
    ("Nepal Standard Time", &["Asia/Kathmandu", "Asia/Katmandu"]),
    ("Central Asia Standard Time", &["Asia/Bishkek", "Asia/Almaty", "Asia/Qostanay", "Asia/Urumqi", "Antarctica/Vostok", "Indian/Chagos"]),
    ("Bangladesh Standard Time", &["Asia/Dhaka", "Asia/Thimphu"]),
    ("Omsk Standard Time", &["Asia/Omsk"]),
    ("Myanmar Standard Time", &["Asia/Yangon", "Asia/Rangoon", "Indian/Cocos"]),
    ("SE Asia Standard Time", &["Asia/Bangkok", "Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Jakarta", "Asia/Phnom_Penh", "Asia/Pontianak", "Asia/Vientiane", "Indian/Christmas"]),
    ("Altai Standard Time", &["Asia/Barnaul"]),
    ("W. Mongolia Standard Time", &["Asia/Hovd"]),
    ("North Asia Standard Time", &["Asia/Krasnoyarsk", "Asia/Novokuznetsk"]),
    ("N. Central Asia Standard Time", &["Asia/Novosibirsk"]),
    ("Tomsk Standard Time", &["Asia/Tomsk"]),
    ("China Standard Time", &["Asia/Shanghai", "Asia/Chongqing", "Asia/Harbin", "Asia/Hong_Kong", "Asia/Macau", "PRC"]),
    ("North Asia East Standard Time", &["Asia/Irkutsk"]),
    ("Singapore Standard Time", &["Asia/Singapore", "Asia/Brunei", "Asia/Kuala_Lumpur", "Asia/Kuching", "Asia/Makassar", "Asia/Manila"]),
    ("Taipei Standard Time", &["Asia/Taipei"]),
    ("Ulaanbaatar Standard Time", &["Asia/Ulaanbaatar"]),
    ("Transbaikal Standard Time", &["Asia/Chita"]),
    ("Tokyo Standard Time", &["Asia/Tokyo", "Asia/Dili", "Asia/Jayapura", "Pacific/Palau", "Japan"]),
    ("North Korea Standard Time", &["Asia/Pyongyang"]),
    ("Korea Standard Time", &["Asia/Seoul"]),
    ("Yakutsk Standard Time", &["Asia/Yakutsk", "Asia/Khandyga"]),
    ("Vladivostok Standard Time", &["Asia/Vladivostok", "Asia/Ust-Nera"]),
    ("Sakhalin Standard Time", &["Asia/Sakhalin"]),
    ("Magadan Standard Time", &["Asia/Magadan"]),
    ("Russia Time Zone 10", &["Asia/Srednekolymsk"]),
    ("Russia Time Zone 11", &["Asia/Kamchatka", "Asia/Anadyr"]),
    // Australia / Pacific
    ("W. Australia Standard Time", &["Australia/Perth", "Australia/West"]),
    ("Aus Central W. Standard Time", &["Australia/Eucla"]),
    ("AUS Central Standard Time", &["Australia/Darwin", "Australia/North"]),
    ("Cen. Australia Standard Time", &["Australia/Adelaide", "Australia/Broken_Hill", "Australia/South"]),
    ("E. Australia Standard Time", &["Australia/Brisbane", "Australia/Lindeman", "Australia/Queensland"]),
    ("AUS Eastern Standard Time", &["Australia/Sydney", "Australia/Melbourne", "Australia/Canberra", "Australia/ACT", "Australia/NSW", "Australia/Victoria"]),
    ("Tasmania Standard Time", &["Australia/Hobart", "Australia/Currie", "Australia/Tasmania", "Antarctica/Macquarie"]),
    ("Lord Howe Standard Time", &["Australia/Lord_Howe"]),
    ("West Pacific Standard Time", &["Pacific/Port_Moresby", "Pacific/Guam", "Pacific/Saipan", "Pacific/Chuuk"]),
    ("Bougainville Standard Time", &["Pacific/Bougainville"]),
    ("Norfolk Standard Time", &["Pacific/Norfolk"]),
    ("Central Pacific Standard Time", &["Pacific/Guadalcanal", "Pacific/Efate", "Pacific/Noumea", "Pacific/Pohnpei", "Pacific/Kosrae"]),
    ("New Zealand Standard Time", &["Pacific/Auckland", "Antarctica/McMurdo", "NZ"]),
    ("Fiji Standard Time", &["Pacific/Fiji"]),
    ("Chatham Islands Standard Time", &["Pacific/Chatham"]),
    ("Tonga Standard Time", &["Pacific/Tongatapu"]),
    ("Samoa Standard Time", &["Pacific/Apia"]),
    ("Line Islands Standard Time", &["Pacific/Kiritimati"]),
    ("Hawaiian Standard Time", &["Pacific/Honolulu", "Pacific/Johnston", "Pacific/Rarotonga", "Pacific/Tahiti", "US/Hawaii"]),
    ("Marquesas Standard Time", &["Pacific/Marquesas"]),
    ("Easter Island Standard Time", &["Pacific/Easter"]),
    // Americas
    ("Aleutian Standard Time", &["America/Adak"]),
    ("Alaskan Standard Time", &["America/Anchorage", "America/Juneau", "America/Metlakatla", "America/Nome", "America/Sitka", "America/Yakutat", "US/Alaska"]),
    ("Pacific Standard Time (Mexico)", &["America/Tijuana", "America/Santa_Isabel"]),
    ("Pacific Standard Time", &["America/Los_Angeles", "America/Vancouver", "US/Pacific", "PST8PDT"]),
    ("US Mountain Standard Time", &["America/Phoenix", "America/Creston", "America/Dawson_Creek", "America/Fort_Nelson", "America/Hermosillo", "US/Arizona"]),
    ("Mountain Standard Time (Mexico)", &["America/Mazatlan"]),
    ("Mountain Standard Time", &["America/Denver", "America/Boise", "America/Cambridge_Bay", "America/Edmonton", "America/Inuvik", "America/Ciudad_Juarez", "US/Mountain", "MST7MDT"]),
    ("Yukon Standard Time", &["America/Whitehorse", "America/Dawson"]),
    ("Central America Standard Time", &["America/Guatemala", "America/Belize", "America/Costa_Rica", "America/El_Salvador", "America/Managua", "America/Tegucigalpa", "Pacific/Galapagos"]),
    ("Central Standard Time", &["America/Chicago", "America/Indiana/Knox", "America/Indiana/Tell_City", "America/Matamoros", "America/Menominee", "America/North_Dakota/Beulah", "America/North_Dakota/Center", "America/North_Dakota/New_Salem", "America/Rankin_Inlet", "America/Resolute", "America/Winnipeg", "US/Central", "CST6CDT"]),
    ("Central Standard Time (Mexico)", &["America/Mexico_City", "America/Bahia_Banderas", "America/Merida", "America/Monterrey", "America/Chihuahua"]),
    ("Canada Central Standard Time", &["America/Regina", "America/Swift_Current"]),
    ("SA Pacific Standard Time", &["America/Bogota", "America/Cayman", "America/Coral_Harbour", "America/Eirunepe", "America/Guayaquil", "America/Jamaica", "America/Lima", "America/Panama", "America/Rio_Branco"]),
    ("Eastern Standard Time (Mexico)", &["America/Cancun"]),
    ("Eastern Standard Time", &["America/New_York", "America/Detroit", "America/Indiana/Petersburg", "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Iqaluit", "America/Kentucky/Louisville", "America/Kentucky/Monticello", "America/Louisville", "America/Montreal", "America/Nassau", "America/Toronto", "US/Eastern", "EST5EDT"]),
    ("US Eastern Standard Time", &["America/Indiana/Indianapolis", "America/Indianapolis", "America/Indiana/Marengo", "America/Indiana/Vevay"]),
    ("Haiti Standard Time", &["America/Port-au-Prince"]),
    ("Cuba Standard Time", &["America/Havana"]),
    ("Turks And Caicos Standard Time", &["America/Grand_Turk"]),
    ("Paraguay Standard Time", &["America/Asuncion"]),
    ("Atlantic Standard Time", &["America/Halifax", "America/Glace_Bay", "America/Goose_Bay", "America/Moncton", "America/Thule", "Atlantic/Bermuda"]),
    ("Venezuela Standard Time", &["America/Caracas"]),
    ("Central Brazilian Standard Time", &["America/Cuiaba", "America/Campo_Grande"]),
    ("SA Western Standard Time", &["America/La_Paz", "America/Anguilla", "America/Antigua", "America/Aruba", "America/Barbados", "America/Blanc-Sablon", "America/Boa_Vista", "America/Curacao", "America/Dominica", "America/Grenada", "America/Guadeloupe", "America/Guyana", "America/Kralendijk", "America/Lower_Princes", "America/Manaus", "America/Marigot", "America/Martinique", "America/Montserrat", "America/Port_of_Spain", "America/Porto_Velho", "America/Puerto_Rico", "America/Santo_Domingo", "America/St_Barthelemy", "America/St_Kitts", "America/St_Lucia", "America/St_Thomas", "America/St_Vincent", "America/Tortola"]),
    ("Pacific SA Standard Time", &["America/Santiago"]),
    ("Newfoundland Standard Time", &["America/St_Johns"]),
    ("Tocantins Standard Time", &["America/Araguaina"]),
    ("E. South America Standard Time", &["America/Sao_Paulo"]),
    ("SA Eastern Standard Time", &["America/Cayenne", "America/Belem", "America/Fortaleza", "America/Maceio", "America/Paramaribo", "America/Recife", "America/Santarem", "Atlantic/Stanley"]),
    ("Argentina Standard Time", &["America/Argentina/Buenos_Aires", "America/Buenos_Aires", "America/Argentina/Cordoba", "America/Cordoba", "America/Argentina/Mendoza", "America/Mendoza", "America/Argentina/Salta", "America/Argentina/Ushuaia"]),
    ("Greenland Standard Time", &["America/Nuuk", "America/Godthab"]),
    ("Montevideo Standard Time", &["America/Montevideo"]),
    ("Magallanes Standard Time", &["America/Punta_Arenas"]),
    ("Saint Pierre Standard Time", &["America/Miquelon"]),
    ("Bahia Standard Time", &["America/Bahia"]),
    ("Azores Standard Time", &["Atlantic/Azores"]),
    ("Cape Verde Standard Time", &["Atlantic/Cape_Verde"]),
    // Fixed offsets (note the inverted sign of the Etc/GMT names)
    ("Dateline Standard Time", &["Etc/GMT+12"]),
    ("UTC-11", &["Etc/GMT+11", "Pacific/Pago_Pago", "Pacific/Niue", "Pacific/Midway"]),
    ("UTC-09", &["Etc/GMT+9", "Pacific/Gambier"]),
    ("UTC-08", &["Etc/GMT+8", "Pacific/Pitcairn"]),
    ("UTC-02", &["Etc/GMT+2", "America/Noronha", "Atlantic/South_Georgia"]),
    ("UTC+12", &["Etc/GMT-12", "Pacific/Funafuti", "Pacific/Kwajalein", "Pacific/Majuro", "Pacific/Nauru", "Pacific/Tarawa", "Pacific/Wake", "Pacific/Wallis"]),
    ("UTC+13", &["Etc/GMT-13", "Pacific/Fakaofo", "Pacific/Kanton", "Pacific/Enderbury"]),
];

/// IANA name for a Windows time zone name (case-insensitive). Names that already are valid
/// IANA zones are passed through.
pub fn to_iana(name: &str) -> Option<String> {
    let name = name.trim();
    if let Some((_, iana)) = ZONES
        .iter()
        .find(|(windows, _)| windows.eq_ignore_ascii_case(name))
    {
        return Some(iana[0].to_string());
    }
    crate::datetime::parse_tz(name).map(|tz| tz.name().to_string())
}

/// Windows time zone name for an IANA zone, if known.
pub fn to_windows(iana: &str) -> Option<&'static str> {
    let iana = iana.trim();
    ZONES
        .iter()
        .find(|(_, names)| names.iter().any(|n| n.eq_ignore_ascii_case(iana)))
        .map(|(windows, _)| *windows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_windows_to_iana() {
        assert_eq!(
            to_iana("W. Europe Standard Time").as_deref(),
            Some("Europe/Berlin")
        );
        assert_eq!(
            to_iana("pacific standard time").as_deref(),
            Some("America/Los_Angeles")
        );
        assert_eq!(to_iana("UTC").as_deref(), Some("UTC"));
        assert_eq!(to_iana("Europe/Vienna").as_deref(), Some("Europe/Vienna"));
        assert_eq!(to_iana("tzone://Microsoft/Custom"), None);
        assert_eq!(to_iana("Customized Time Zone"), None);
    }

    #[test]
    fn maps_iana_to_windows() {
        assert_eq!(to_windows("Europe/Berlin"), Some("W. Europe Standard Time"));
        assert_eq!(to_windows("Europe/Zurich"), Some("W. Europe Standard Time"));
        assert_eq!(to_windows("Europe/Paris"), Some("Romance Standard Time"));
        assert_eq!(
            to_windows("America/New_York"),
            Some("Eastern Standard Time")
        );
        assert_eq!(to_windows("Asia/Kolkata"), Some("India Standard Time"));
        assert_eq!(
            to_windows("Australia/Melbourne"),
            Some("AUS Eastern Standard Time")
        );
        assert_eq!(to_windows("Etc/UTC"), Some("UTC"));
        assert_eq!(to_windows("Mars/Olympus_Mons"), None);
    }

    #[test]
    fn every_canonical_name_is_a_valid_iana_zone() {
        for (windows, names) in ZONES {
            assert!(
                crate::datetime::parse_tz(names[0]).is_some(),
                "{windows}: {} is not a known IANA zone",
                names[0]
            );
        }
    }
}
