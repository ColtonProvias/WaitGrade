"""Macros for incremental per-agency GTFS compilation under Bazel."""

def gtfs_feed_shard(name, feed_id, zip_src, manual = True):
    """Generates a deterministic .schedule.capnp.bin shard for a single GTFS feed.

    Args:
        name: Target name (e.g. "caltrain_shard").
        feed_id: Feed identifier matching config/feeds/*.cue (e.g. "caltrain").
        zip_src: Label of the agency's .zip archive (e.g. "@gtfs_zips//:caltrain.zip").
        manual: Whether to tag this target `manual` so offline `bazel test //...`
            does not fail when optional upstream zips have not been downloaded.
    """
    out_file = "{}.schedule.capnp.bin".format(feed_id)
    tags = ["manual"] if manual else []
    native.genrule(
        name = name,
        srcs = [
            "//config:exported_config",
            zip_src,
        ],
        outs = [out_file],
        cmd = (
            "$(execpath //tools/gtfs-compiler:gtfs_compiler) compile-feed " +
            "--config $(execpath //config:exported_config) " +
            "--feed-id {} ".format(feed_id) +
            "--zip $(execpath {}) ".format(zip_src) +
            "--out-capnp $@"
        ),
        tools = ["//tools/gtfs-compiler:gtfs_compiler"],
        tags = tags,
        visibility = ["//visibility:public"],
    )
