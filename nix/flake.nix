{
  description =
    "WaitGrade developer environment: system tools only; JS deps stay npm-managed";

  # Temporary: this flake lives in nix/ and is used as `path:./nix` until a
  # Nix release includes NixOS/nix#16997 (sha256 repo support); then move it
  # to the root and use rust-overlay. See docs/adr/0023.
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs =
    {
      self,
      nixpkgs,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems f;
      # Prebuilt npm binaries (Playwright, workerd) are not Nix-packaged, so
      # host-requirement validation is skipped (ADR 0023).
      shellHook = ''
        if [ -z "''${PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS:-}" ]; then
          export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
        fi
      '';
    in
    {
      devShells = forAllSystems (
        system:
        let
          pkgs = import nixpkgs { inherit system; };
        in
        {
          default = pkgs.mkShell {
            packages = [
              # rustup reads rust-toolchain.toml at the repo root automatically.
              pkgs.rustup
              # Deliberate major pin matching CI; nixpkgs updates minor/patch.
              pkgs.nodejs_22
              pkgs.cue
              pkgs.capnproto
              pkgs.ruff
              pkgs.cargo-deny
              pkgs.cargo-machete
              # Python Playwright comes from the pip venv (setup-playwright).
              pkgs.python312
              pkgs.just
              pkgs.actionlint
              pkgs.shellcheck
              pkgs.git
              pkgs.jq
            ];
            inherit shellHook;
          };
        }
      );
      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt);
    };
}
