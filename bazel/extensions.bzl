EXPECTED_FEED_ZIPS = [
    "ac-transit-brt.zip",
    "ace-rail.zip",
    "amtrak.zip",
    "bart.zip",
    "caltrain.zip",
    "community-transit-swift.zip",
    "cta.zip",
    "ctrail-hartford.zip",
    "exo-trains.zip",
    "gg-ferry.zip",
    "go-transit.zip",
    "kc-metro-rapid.zip",
    "lametro-brt.zip",
    "lametro-rail.zip",
    "lirr.zip",
    "marc.zip",
    "mbta.zip",
    "mdot-lrt.zip",
    "mdot-metro.zip",
    "metra.zip",
    "metrolink.zip",
    "mnr.zip",
    "mta-subway.zip",
    "muni.zip",
    "njt-rail.zip",
    "ny-waterway.zip",
    "nyc-ferry.zip",
    "pace-pulse.zip",
    "patco.zip",
    "path.zip",
    "rem.zip",
    "rioc-tram.zip",
    "seattle-monorail.zip",
    "septa-metro.zip",
    "septa-rail.zip",
    "sf-bay-ferry.zip",
    "si-ferry.zip",
    "smart.zip",
    "sound-transit.zip",
    "south-shore.zip",
    "stm.zip",
    "ttc.zip",
    "up-express.zip",
    "vre.zip",
    "vta.zip",
    "wmata-rail.zip",
    "wsf.zip",
]

def _cue_bin_impl(repository_ctx):
    if repository_ctx.os.name == "linux" and repository_ctx.os.arch in ("amd64", "x86_64"):
        repository_ctx.download_and_extract(
            url = "https://github.com/cue-lang/cue/releases/download/v0.18.0/cue_v0.18.0_linux_amd64.tar.gz",
            sha256 = "6f763cc20c42174344fbead70737714d63a50c3fa7ec71179e67974c4f9c5f81",
        )
    else:
        found = repository_ctx.which("cue")
        if not found:
            for cand in [
                "/opt/homebrew/bin/cue",
                "/usr/local/bin/cue",
                repository_ctx.os.environ.get("HOME", "") + "/.local/bin/cue",
            ]:
                p = repository_ctx.path(cand)
                if p.exists:
                    found = p
                    break
        if not found:
            fail("Could not locate `cue` CLI on non-linux-amd64 host.")
        repository_ctx.symlink(found, "cue")

    repository_ctx.file("BUILD.bazel", 'exports_files(["cue"])\n')

_cue_bin_repo = repository_rule(
    implementation = _cue_bin_impl,
    environ = ["HOME", "PATH"],
)

def _local_capnp_impl(repository_ctx):
    found = repository_ctx.which("capnp")
    if not found:
        for cand in ["/usr/bin/capnp", "/usr/local/bin/capnp", "/opt/homebrew/bin/capnp"]:
            p = repository_ctx.path(cand)
            if p.exists:
                found = p
                break
    if not found:
        fail("Missing `capnp` compiler CLI (install `capnproto`).")

    repository_ctx.symlink(found, "capnp")
    repository_ctx.file("BUILD.bazel", 'exports_files(["capnp"])\n')

_local_capnp_repo = repository_rule(
    implementation = _local_capnp_impl,
    environ = ["PATH"],
)

def _gtfs_zips_impl(repository_ctx):
    ws_root = repository_ctx.path(repository_ctx.attr.root_module_file).dirname
    feeds_dir = ws_root.get_child(".cache").get_child("feeds")

    rules = ['package(default_visibility = ["//visibility:public"])\n']
    for zname in EXPECTED_FEED_ZIPS:
        src = feeds_dir.get_child(zname)
        if feeds_dir.exists and src.exists:
            repository_ctx.symlink(src, zname)
            rules.append('exports_files(["{}"])\n'.format(zname))
        else:
            rules.append(
                """genrule(
    name = "{name}",
    outs = ["{name}"],
    cmd = "echo 'Missing .cache/feeds/{name}; run npm run refresh:gtfs' >&2; exit 1",
    tags = ["manual"],
)
""".format(name = zname),
            )

    repository_ctx.file("BUILD.bazel", "\n".join(rules))

_gtfs_zips_repo = repository_rule(
    implementation = _gtfs_zips_impl,
    attrs = {
        "root_module_file": attr.label(mandatory = True),
    },
)

def _waitgrade_tools_impl(_module_ctx):
    _cue_bin_repo(name = "cue_bin")
    _local_capnp_repo(name = "local_capnp")
    _gtfs_zips_repo(
        name = "gtfs_zips",
        root_module_file = Label("//:MODULE.bazel"),
    )

waitgrade_tools = module_extension(
    implementation = _waitgrade_tools_impl,
)
