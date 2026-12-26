//! Importes FOC con dos decimales.
//!
//! En MySQL y en Rust se guardan como enteros en centiFOC (1 FOC = 100).
//! La API y el launcher los exponen como números decimales (p. ej. 12.34).

use serde::ser::Serializer;
use serde_json::Value;

pub(crate) const FOC_SCALE: i64 = 100;
/// Tope de oro manejable por el cliente/servidor de WoW 3.3.5a.
pub(crate) const MAX_CHARACTER_MONEY: u64 = 2_147_483_646;
/// Tope conservador para que los importes sigan siendo exactos en `f64`/Lua 5.2.
pub(crate) const MAX_WALLET_CENTI: i64 = 9_000_000_000_000_000;

pub(crate) fn centi_to_foc(centi: i64) -> f64 {
    centi as f64 / FOC_SCALE as f64
}

pub(crate) fn format_centi(centi: i64) -> String {
    let sign = if centi < 0 { "-" } else { "" };
    let absolute = (centi as i128).abs();
    let whole = absolute / 100;
    let fraction = absolute % 100;
    if fraction == 0 {
        format!("{sign}{whole}")
    } else if fraction % 10 == 0 {
        format!("{sign}{whole}.{}", fraction / 10)
    } else {
        format!("{sign}{whole}.{fraction:02}")
    }
}

pub(crate) fn serialize_centi_as_foc<S>(centi: &i64, serializer: S) -> Result<S::Ok, S::Error>
where
    S: Serializer,
{
    serializer.serialize_f64(centi_to_foc(*centi))
}

/// Convierte un número JSON o una cadena decimal (máximo dos decimales) a centiFOC.
pub(crate) fn parse_foc_centi(value: &Value) -> Result<i64, String> {
    let raw = match value {
        Value::Number(number) => number.to_string(),
        Value::String(text) => text.trim().replace(',', "."),
        _ => return Err("La cantidad FOC debe ser un número decimal.".to_string()),
    };
    parse_foc_text(&raw)
}

pub(crate) fn parse_foc_text(raw: &str) -> Result<i64, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Err("La cantidad FOC está vacía.".to_string());
    }
    let (negative, unsigned) = if let Some(rest) = text.strip_prefix('-') {
        (true, rest)
    } else if let Some(rest) = text.strip_prefix('+') {
        (false, rest)
    } else {
        (false, text)
    };
    if unsigned.is_empty() {
        return Err("La cantidad FOC no es válida.".to_string());
    }
    let mut parts = unsigned.split('.');
    let whole_part = parts.next().unwrap_or_default();
    let fraction_part = parts.next();
    if parts.next().is_some() {
        return Err("La cantidad FOC tiene un formato decimal no válido.".to_string());
    }
    if whole_part.is_empty() || !whole_part.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("La cantidad FOC debe usar solo dígitos y un punto decimal.".to_string());
    }
    let fraction = match fraction_part {
        None => 0_i64,
        Some(value) => {
            if value.is_empty()
                || value.len() > 2
                || !value.bytes().all(|byte| byte.is_ascii_digit())
            {
                return Err("La cantidad FOC admite como máximo dos decimales.".to_string());
            }
            let mut digits = value.to_string();
            while digits.len() < 2 {
                digits.push('0');
            }
            digits
                .parse::<i64>()
                .map_err(|_| "La cantidad FOC no es válida.".to_string())?
        }
    };
    let whole = whole_part
        .parse::<i128>()
        .map_err(|_| "La cantidad FOC es demasiado grande.".to_string())?;
    let mut centi = whole
        .checked_mul(100)
        .and_then(|value| value.checked_add(fraction as i128))
        .ok_or_else(|| "La cantidad FOC es demasiado grande.".to_string())?;
    if negative {
        centi = -centi;
    }
    i64::try_from(centi).map_err(|_| "La cantidad FOC es demasiado grande.".to_string())
}

/// Cobre que cuesta comprar FOC (redondeo hacia arriba) o que se recibe al venderlo (hacia abajo).
pub(crate) fn copper_from_foc_centi(
    foc_centi: i64,
    copper_per_foc: u64,
    round_up: bool,
) -> Option<i64> {
    if foc_centi < 0 || copper_per_foc == 0 {
        return None;
    }
    let product = foc_centi as i128 * copper_per_foc as i128;
    let copper = if round_up {
        (product + 99) / 100
    } else {
        product / 100
    };
    if copper <= 0 || copper > i64::MAX as i128 {
        None
    } else {
        Some(copper as i64)
    }
}

/// Precio en centiFOC para un artículo cuyo precio base está en cobre.
/// Se redondea hacia arriba para no regalar fracciones de FOC.
pub(crate) fn foc_price_centi_from_copper(price_copper: u64, buy_rate_copper: u64) -> Option<i64> {
    if buy_rate_copper == 0 {
        return None;
    }
    let numerator = price_copper as u128 * 100_u128;
    let rate = buy_rate_copper as u128;
    let centi = (numerator + rate - 1) / rate;
    if centi > i64::MAX as u128 {
        None
    } else {
        Some(centi as i64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_and_formats_decimal_foc() {
        assert_eq!(parse_foc_centi(&json!(1.25)).unwrap(), 125);
        assert_eq!(parse_foc_centi(&json!("0.01")).unwrap(), 1);
        assert_eq!(parse_foc_centi(&json!("12.5")).unwrap(), 1250);
        assert_eq!(parse_foc_centi(&json!("-2.34")).unwrap(), -234);
        assert!(parse_foc_centi(&json!("1.234")).is_err());
        assert!(parse_foc_centi(&json!("abc")).is_err());
        assert!(parse_foc_centi(&json!("")).is_err());
        assert_eq!(format_centi(125), "1.25");
        assert_eq!(format_centi(120), "1.2");
        assert_eq!(format_centi(100), "1");
        assert_eq!(format_centi(-5), "-0.05");
    }

    #[test]
    fn converts_between_foc_and_copper() {
        assert_eq!(copper_from_foc_centi(125, 10_000, true), Some(12_500));
        assert_eq!(copper_from_foc_centi(1, 9_001, false), Some(90));
        assert_eq!(copper_from_foc_centi(1, 9_001, true), Some(91));
        assert_eq!(foc_price_centi_from_copper(10_000, 10_000), Some(100));
        assert_eq!(foc_price_centi_from_copper(12_345, 10_000), Some(124));
        assert_eq!(foc_price_centi_from_copper(0, 10_000), Some(0));
        assert_eq!(foc_price_centi_from_copper(100, 0), None);
    }
}
