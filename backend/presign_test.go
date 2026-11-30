package main

import (
	"strings"
	"testing"
)

func newPresignTestPlugin(t *testing.T) *plugin {
	t.Helper()
	config, pluginError := parseConnection(map[string]any{
		"connection": map[string]any{
			"id":       "connection-1",
			"database": "example-bucket",
			"username": "access-key",
			"external_config": map[string]any{
				"endpoint": "https://s3.example.com",
				"region":   "us-east-1",
			},
			"connection_secrets": map[string]any{"secret_key": "secret-key"},
		},
	})
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	connection, pluginError := createConnection(config)
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	return &plugin{connections: map[string]*s3Connection{"connection-1": connection}}
}

func newPresignTestPluginWithConfig(t *testing.T, externalConfig map[string]any) *plugin {
	t.Helper()
	merged := map[string]any{"endpoint": "https://s3.example.com", "region": "us-east-1"}
	for key, value := range externalConfig {
		merged[key] = value
	}
	config, pluginError := parseConnection(map[string]any{
		"connection": map[string]any{
			"id":                "connection-1",
			"database":          "example-bucket",
			"username":          "access-key",
			"external_config":   merged,
			"connection_secrets": map[string]any{"secret_key": "secret-key"},
		},
	})
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	connection, pluginError := createConnection(config)
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	return &plugin{connections: map[string]*s3Connection{"connection-1": connection}}
}

func TestPresignObjectReturnsSignedUrl(t *testing.T) {
	instance := newPresignTestPlugin(t)
	result, pluginError := instance.presignObject(map[string]any{
		"connectionId": "connection-1",
		"uri":          "s3://example-bucket/photos/pic%201.png",
		"expires":      float64(3600),
	})
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	urlString, _ := result.(map[string]any)["url"].(string)
	if !strings.Contains(urlString, "/photos/pic%201.png") {
		t.Fatalf("expected the object key in the URL, got %q", urlString)
	}
	if !strings.Contains(urlString, "X-Amz-Signature=") {
		t.Fatalf("expected a signed URL, got %q", urlString)
	}
	if !strings.Contains(urlString, "X-Amz-Expires=3600") {
		t.Fatalf("expected the requested expiry, got %q", urlString)
	}
	if expires, _ := result.(map[string]any)["expiresIn"].(int); expires != 3600 {
		t.Fatalf("expected expiresIn 3600, got %#v", result.(map[string]any)["expiresIn"])
	}
}

func TestPresignObjectDefaultsAndCapsExpiry(t *testing.T) {
	instance := newPresignTestPlugin(t)
	result, pluginError := instance.presignObject(map[string]any{"connectionId": "connection-1", "uri": "s3://example-bucket/a.txt"})
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	if expires, _ := result.(map[string]any)["expiresIn"].(int); expires != defaultShareExpires {
		t.Fatalf("expected default expiry %d, got %#v", defaultShareExpires, result.(map[string]any)["expiresIn"])
	}
	if _, pluginError := instance.presignObject(map[string]any{"connectionId": "connection-1", "uri": "s3://example-bucket/a.txt", "expires": float64(maxShareExpires + 1)}); pluginError == nil {
		t.Fatal("expected expiry beyond 7 days to be rejected")
	}
}

func TestPresignObjectRequiresFileURI(t *testing.T) {
	instance := newPresignTestPlugin(t)
	for _, uri := range []string{"s3://example-bucket/", "s3://example-bucket/photos/"} {
		if _, pluginError := instance.presignObject(map[string]any{"connectionId": "connection-1", "uri": uri}); pluginError == nil {
			t.Fatalf("expected %q to be rejected as a share target", uri)
		}
	}
}

func TestPresignObjectEndpointDirectURL(t *testing.T) {
	t.Run("auto falls back to path style on custom endpoints", func(t *testing.T) {
		instance := newPresignTestPlugin(t)
		result, pluginError := instance.presignObject(map[string]any{
			"connectionId": "connection-1", "uri": "s3://example-bucket/photos/pic%201.png", "style": "endpoint",
		})
		if pluginError != nil {
			t.Fatal(pluginError.Message)
		}
		urlString, _ := result.(map[string]any)["url"].(string)
		if urlString != "https://s3.example.com/example-bucket/photos/pic%201.png" {
			t.Fatalf("unexpected endpoint URL: %q", urlString)
		}
		if permanent, _ := result.(map[string]any)["permanent"].(bool); !permanent {
			t.Fatalf("expected the permanent flag, got %#v", result)
		}
		if _, hasExpiry := result.(map[string]any)["expiresIn"]; hasExpiry {
			t.Fatalf("direct links must not carry expiresIn, got %#v", result)
		}
	})
	t.Run("virtual addressing puts the bucket in the host", func(t *testing.T) {
		instance := newPresignTestPluginWithConfig(t, map[string]any{"addressing_style": "virtual"})
		result, pluginError := instance.presignObject(map[string]any{
			"connectionId": "connection-1", "uri": "s3://example-bucket/photos/pic%201.png", "style": "endpoint",
		})
		if pluginError != nil {
			t.Fatal(pluginError.Message)
		}
		urlString, _ := result.(map[string]any)["url"].(string)
		if urlString != "https://example-bucket.s3.example.com/photos/pic%201.png" {
			t.Fatalf("unexpected virtual-hosted URL: %q", urlString)
		}
	})
}

func TestPresignObjectCustomDirectURL(t *testing.T) {
	instance := newPresignTestPluginWithConfig(t, map[string]any{
		"public_url_base": "https://cdn.example.com/assets/",
		"base_path":       "/site",
	})
	result, pluginError := instance.presignObject(map[string]any{
		"connectionId": "connection-1", "uri": "s3://example-bucket/photos/pic%201.png", "style": "custom",
	})
	if pluginError != nil {
		t.Fatal(pluginError.Message)
	}
	// 直链必须使用 remote key（含 base_path 映射），public_url_base 去尾斜杠拼接。
	urlString, _ := result.(map[string]any)["url"].(string)
	if urlString != "https://cdn.example.com/assets/site/photos/pic%201.png" {
		t.Fatalf("unexpected custom URL: %q", urlString)
	}
}

func TestPresignObjectDirectStylesValidateInput(t *testing.T) {
	instance := newPresignTestPlugin(t)
	if _, pluginError := instance.presignObject(map[string]any{
		"connectionId": "connection-1", "uri": "s3://example-bucket/a.txt", "style": "custom",
	}); pluginError == nil {
		t.Fatal("expected custom style without public_url_base to be rejected")
	}
	if _, pluginError := instance.presignObject(map[string]any{
		"connectionId": "connection-1", "uri": "s3://example-bucket/a.txt", "style": "bogus",
	}); pluginError == nil {
		t.Fatal("expected unknown style to be rejected")
	}
}
