//! The user's corrections that are replaced as soon as the words are recognized, wherever
//! they stand, before polish or when there is none.

/// Replaces each pattern with its replacement in one pass from the start: the longest
/// pattern that fits at a place wins, and what was put in is not looked at again. A pattern
/// that begins or ends with a letter or digit of a Latin script fits only where a word
/// begins or ends, and Latin letters are compared without regard to case.
pub fn apply(text: &str, rules: &[(String, String)]) -> String {
    let mut rules: Vec<(Vec<char>, &str)> = rules
        .iter()
        .filter(|(pattern, _)| !pattern.trim().is_empty())
        .map(|(pattern, replacement)| (pattern.chars().collect(), replacement.as_str()))
        .collect();
    if rules.is_empty() {
        return text.to_string();
    }
    rules.sort_by_key(|(pattern, _)| std::cmp::Reverse(pattern.len()));
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while at < chars.len() {
        let found = rules.iter().find(|(pattern, _)| fits(&chars, at, pattern));
        match found {
            Some((pattern, replacement)) => {
                out.push_str(replacement);
                at += pattern.len();
            }
            None => {
                out.push(chars[at]);
                at += 1;
            }
        }
    }
    out
}

fn wordish(c: char) -> bool {
    c.is_ascii_alphanumeric() || (c.is_alphabetic() && (c as u32) < 0x0250)
}

fn fits(chars: &[char], at: usize, pattern: &[char]) -> bool {
    let end = at + pattern.len();
    if end > chars.len() {
        return false;
    }
    let same = chars[at..end]
        .iter()
        .zip(pattern)
        .all(|(one, other)| one.to_lowercase().eq(other.to_lowercase()));
    if !same {
        return false;
    }
    let starts_word = pattern.first().is_some_and(|c| wordish(*c));
    let ends_word = pattern.last().is_some_and(|c| wordish(*c));
    if starts_word && at > 0 && wordish(chars[at - 1]) {
        return false;
    }
    if ends_word && end < chars.len() && wordish(chars[end]) {
        return false;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(one, other)| (one.to_string(), other.to_string()))
            .collect()
    }

    #[test]
    fn replaces_the_longest_fit_once() {
        let rules = rules(&[("open type", "Open"), ("open type less", "OpenTypeless")]);
        assert_eq!(
            apply("try open type less now", &rules),
            "try OpenTypeless now"
        );
        // What was put in is not replaced again.
        let chain = super::tests::rules(&[("a", "b"), ("b", "c")]);
        assert_eq!(apply("a b", &chain), "b c");
    }

    #[test]
    fn latin_words_fit_only_whole_and_in_any_case() {
        let rules = rules(&[("cloud", "Claude")]);
        assert_eq!(apply("Cloud and cloudy", &rules), "Claude and cloudy");
    }

    #[test]
    fn chinese_fits_anywhere() {
        let rules = rules(&[("扣子", "Coze"), ("千万", "Qwen")]);
        assert_eq!(apply("用扣子做的", &rules), "用Coze做的");
        assert_eq!(apply("没有规则", &[]), "没有规则");
    }
}
