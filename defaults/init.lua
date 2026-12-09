-- Reference configuration. Copy selected settings to $XDG_CONFIG_HOME/pollux/init.lua
-- or ~/.config/pollux/init.lua. Pollux starts with defaults/config.json.

-- pollux.config.set("explorer.ignored", { ".git", "node_modules", ".DS_Store", "dist" })

-- pollux.action.register("my.scroll_down", function(ctx)
--   return pollux.action.run("scroll.down", { pixels = ctx.args.pixels or 80 })
-- end)

-- Scripts under pollux/lua/ are available through require, for example:
-- require("my_plugin").setup()
