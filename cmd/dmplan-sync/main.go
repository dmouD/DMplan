// Command dmplan-sync serves one private workspace and provides local admin commands.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"dmplan/internal/syncserver"
)

const usage = `Usage: dmplan-sync <command> [-data DIR]
  serve   [-listen 127.0.0.1:8787]   Serve one private space (use HTTPS proxy)
  pair                              Print a one-time code valid for 10 minutes
  devices                           List paired device IDs, UTC times and names
  revoke  -id DEVICEID              Revoke a device for future requests

Default data directory: ./dmplan-sync-data. Use the same directory for all commands.
Only one server process may write a directory. Media are never auto-deleted.`

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

func run(args []string) error {
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		fmt.Println(usage)
		return nil
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	dir := flags.String("data", "./dmplan-sync-data", "persistent data directory")
	var listen, id string
	switch args[0] {
	case "serve":
		flags.StringVar(&listen, "listen", "127.0.0.1:8787", "HTTP bind address")
	case "revoke":
		flags.StringVar(&id, "id", "", "paired device ID")
	case "devices", "pair":
	default:
		return errors.New(usage)
	}
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() > 0 || *dir == "" {
		return errors.New(usage)
	}
	switch args[0] {
	case "pair":
		code, err := syncserver.NewPairCode(*dir)
		if err != nil {
			return err
		}
		fmt.Println(code)
	case "devices":
		devices, err := syncserver.Devices(*dir)
		if err != nil {
			return err
		}
		fmt.Println("DEVICE_ID\tPAIRED_UTC\tNAME")
		for _, d := range devices {
			fmt.Printf("%s\t%s\t%q\n", d.ID, d.CreatedAt, d.Name)
		}
	case "revoke":
		return syncserver.Revoke(*dir, id)
	case "serve":
		if listen == "" {
			return errors.New("missing listen address")
		}
		return serve(*dir, listen)
	}
	return nil
}

func serve(dir, listen string) error {
	handler, err := syncserver.New(dir)
	if err != nil {
		return err
	}
	srv := &http.Server{
		Addr: listen, Handler: handler, ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout: 5 * time.Minute, WriteTimeout: 15 * time.Minute,
		IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	result := make(chan error, 1)
	go func() {
		log.Printf("DMplan sync listening on %s (HTTP)", listen)
		result <- srv.ListenAndServe()
	}()
	select {
	case err := <-result:
		return err
	case <-ctx.Done():
		deadline, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		return srv.Shutdown(deadline)
	}
}
