CREATE TABLE "provider_usage_daily" (
	"day" date,
	"provider" text,
	"model" text,
	"label" text,
	"calls" bigint DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_nano_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "provider_usage_daily_pkey" PRIMARY KEY("day","provider","model","label"),
	CONSTRAINT "provider_usage_daily_label_not_blank" CHECK (length(trim("label")) > 0),
	CONSTRAINT "provider_usage_daily_calls_nonnegative" CHECK ("calls" >= 0),
	CONSTRAINT "provider_usage_daily_input_tokens_nonnegative" CHECK ("input_tokens" >= 0),
	CONSTRAINT "provider_usage_daily_output_tokens_nonnegative" CHECK ("output_tokens" >= 0),
	CONSTRAINT "provider_usage_daily_cost_nano_usd_nonnegative" CHECK ("cost_nano_usd" >= 0)
);
