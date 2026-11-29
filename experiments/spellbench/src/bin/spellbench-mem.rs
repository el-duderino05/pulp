// SPDX-License-Identifier: MPL-2.0
//! `spellbench-mem <aff-path> <dic-path>`: prints one JSON line with the
//! resident memory before and after loading the dictionary, and the load time.

use std::time::Instant;

/// Resident set size in bytes of this process (Windows and Linux only).
fn rss() -> u64 {
    #[cfg(windows)]
    {
        #[repr(C)]
        struct Counters {
            cb: u32,
            page_fault_count: u32,
            peak_working_set: usize,
            working_set: usize,
            rest: [usize; 6],
        }
        #[link(name = "psapi")]
        extern "system" {
            fn K32GetProcessMemoryInfo(process: isize, counters: *mut Counters, cb: u32) -> i32;
            fn GetCurrentProcess() -> isize;
        }
        // SAFETY: plain FFI call; the struct matches PROCESS_MEMORY_COUNTERS.
        unsafe {
            let mut c: Counters = std::mem::zeroed();
            c.cb = std::mem::size_of::<Counters>() as u32;
            K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb);
            c.working_set as u64
        }
    }
    #[cfg(not(windows))]
    {
        let s = std::fs::read_to_string("/proc/self/statm").unwrap_or_default();
        let pages: u64 = s
            .split_whitespace()
            .nth(1)
            .and_then(|p| p.parse().ok())
            .unwrap_or(0);
        pages * 4096
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: spellbench-mem <aff-path> <dic-path>");
        std::process::exit(2);
    }
    let aff = std::fs::read_to_string(&args[1]).expect("read aff");
    let dic = std::fs::read_to_string(&args[2]).expect("read dic");
    let before = rss();
    let t = Instant::now();
    let engine = spellbench::load(&aff, &dic).expect("load dictionary");
    let load_ms = t.elapsed().as_secs_f64() * 1000.0;
    let after = rss();
    std::hint::black_box(&engine);
    println!(r#"{{"rss_before": {before}, "rss_after": {after}, "load_ms": {load_ms:.1}}}"#);
}
