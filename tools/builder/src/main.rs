#![allow(non_snake_case, non_upper_case_globals)]

mod action;
mod constants;
mod process;

use colored::Colorize;
use dialoguer::theme::ColorfulTheme;
use dialoguer::Select;
use crate::action::Action;

fn printBanner()
{
	println!();
	println!("  {}", constants::appName.bright_white());
	println!("  {}", "builder - no admin required".bright_black());
	println!();
}

fn printUsage()
{
	println!("usage: microsoftedgesetup-builder [build|build-run|dev|run|clean]");
	println!("run without arguments for the interactive menu");
}

fn handleAction(action: Action) -> bool
{
	if matches!(action, Action::Exit)
	{
		return false;
	}

	if let Err(error) = action.run()
	{
		println!("\n{} {}", "error:".red(), error);
	}

	println!();
	true
}

fn chooseAction() -> Option<Action>
{
	let actions = [Action::Build, Action::BuildAndRun, Action::DevMode, Action::Run, Action::Clean, Action::Exit];
	let labels: Vec<&str> = actions.iter().map(|action| action.label()).collect();

	let selection = Select::with_theme(&ColorfulTheme::default())
		.with_prompt("select")
		.items(&labels)
		.default(0)
		.interact();

	match selection
	{
		Ok(index) => Some(actions[index]),
		Err(_) => None
	}
}

fn main()
{
	printBanner();

	if let Some(argument) = std::env::args().nth(1)
	{
		match argument.as_str()
		{
			"build" =>
			{
				handleAction(Action::Build);
			}
			"build-run" | "build-and-run" =>
			{
				handleAction(Action::BuildAndRun);
			}
			"dev" | "dev-mode" =>
			{
				handleAction(Action::DevMode);
			}
			"run" =>
			{
				handleAction(Action::Run);
			}
			"clean" =>
			{
				handleAction(Action::Clean);
			}
			"--help" | "-h" => printUsage(),
			_ =>
			{
				println!("{} unknown action: {argument}", "error:".red());
				printUsage();
			}
		};
		return;
	}

	while let Some(action) = chooseAction()
	{
		if !handleAction(action)
		{
			break;
		}
	}
}
